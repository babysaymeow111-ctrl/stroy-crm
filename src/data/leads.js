// Единое хранилище заявок.
// Заявка: { id, ownerUsername, ownerName, title, client, phone, object,
//          comment, status, documents: [...], createdAt, updatedAt }
//
// Права:
//  - директор видит и редактирует все заявки компании;
//  - продавец видит только свои заявки и их статусы;
//  - заявка «у отдела» (legal/accounting/construction): редактировать могут
//    только сотрудники этого отдела и её владелец (продавец);
//  - документы (pdf/excel/word) прикрепляют юристы и бухгалтеры (+ директор).

import { readJson, writeJson, managerKey, deptKey, DEPARTMENTS, STATUS_DEPT } from './handoff.js';
import { migrateStatus } from '../pages/sales/leadStatus.jsx';
import { listCompanies, migrateLegacyCompany } from './store.js';

export const LEADS_KEY = 'stroycrm:leads';

// лимит одного файла: localStorage мал, храним как data URL
export const DOC_MAX_SIZE = 2 * 1024 * 1024;
export const DOC_ACCEPT = '.pdf,.xls,.xlsx,.doc,.docx';

const normalize = (l) => ({
  documents: [],
  ...l,
  status: migrateStatus(l.status),
});

// одноразовый перенос старых хранилищ (списки менеджеров + очереди отделов).
// Если компания уже перенесена (мультитенантная схема) — заявки получают её companyId.
function migrateLegacy() {
  if (localStorage.getItem(LEADS_KEY)) return;
  migrateLegacyCompany();
  const companies = listCompanies();
  const companyId = companies.length === 1 ? companies[0].id : null;
  const byId = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    const m = key && key.match(/^stroycrm:sales:(.+)$/);
    if (!m) continue;
    for (const l of readJson(key, [])) {
      byId[l.id] = {
        ...normalize(l),
        companyId,
        ownerUsername: m[1],
        ownerName: l.ownerName || m[1],
      };
    }
  }
  // подтягиваем ФИО менеджера из очередей отделов, если там есть
  for (const deptId of Object.keys(DEPARTMENTS)) {
    for (const e of readJson(deptKey(deptId), [])) {
      if (byId[e.leadId] && e.ownerName) byId[e.leadId].ownerName = e.ownerName;
    }
  }
  if (Object.values(byId).length > 0) writeJson(LEADS_KEY, Object.values(byId));
}

// заявки только одной компании
export function loadLeads(companyId) {
  migrateLegacy();
  return readJson(LEADS_KEY, [])
    .filter((l) => l.companyId === companyId)
    .map(normalize);
}

export function saveLeads(companyId, list) {
  const others = readJson(LEADS_KEY, []).filter((l) => l.companyId !== companyId);
  writeJson(LEADS_KEY, [...others, ...list.map((l) => ({ ...l, companyId }))]);
}

export function createLead(data, owner) {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    ownerUsername: owner.username,
    ownerName: owner.name,
    title: data.title,
    client: data.client,
    phone: data.phone,
    object: data.object,
    comment: data.comment,
    status: 'new',
    documents: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function updateLead(companyId, id, patch) {
  const next = loadLeads(companyId).map((l) =>
    l.id === id ? { ...l, ...patch, updatedAt: new Date().toISOString() } : l
  );
  saveLeads(companyId, next);
  return next;
}

export function deleteLead(companyId, id) {
  saveLeads(
    companyId,
    loadLeads(companyId).filter((l) => l.id !== id)
  );
}

export function addDocument(companyId, leadId, doc) {
  return updateLead(companyId, leadId, {
    documents: [
      ...(loadLeads(companyId).find((l) => l.id === leadId)?.documents || []),
      doc,
    ],
  });
}

export function removeDocument(companyId, leadId, docId) {
  const lead = loadLeads(companyId).find((l) => l.id === leadId);
  if (!lead) return loadLeads(companyId);
  return updateLead(companyId, leadId, {
    documents: (lead.documents || []).filter((d) => d.id !== docId),
  });
}

// файл → запись документа (data URL). Вызывать из обработчика <input type=file>.
export function fileToDoc(file, user) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve({
        id: crypto.randomUUID(),
        name: file.name,
        size: file.size,
        dataUrl: reader.result,
        uploadedBy: user.name,
        uploadedAt: new Date().toISOString(),
      });
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
}

export function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' Б';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' КБ';
  return (bytes / (1024 * 1024)).toFixed(1) + ' МБ';
}

// ——— права ———

// может ли пользователь редактировать заявку
export function canEditLead(lead, user) {
  if (!user || !lead) return false;
  if (user.role === 'director') return true;
  if (lead.ownerUsername === user.username) return true;
  // заявка «у отдела» — её сотрудники тоже могут редактировать
  return !!user.role && STATUS_DEPT[lead.status] === user.role;
}

// документы прикрепляют юристы, бухгалтеры и директор
export function canUploadDocs(user) {
  if (!user) return false;
  return user.role === 'director' || user.role === 'legal' || user.role === 'accounting';
}

// что видит продавец: только свои заявки; директор — все
export function leadsForSales(leads, user) {
  if (!user) return [];
  if (user.role === 'director') return leads;
  return leads.filter((l) => l.ownerUsername === user.username);
}

// очередь отдела: заявки, которые сейчас находятся в этом статусе
export function leadsForDept(leads, deptId) {
  return leads.filter((l) => l.status === deptId);
}

// в каком отделе сейчас заявка (или null)
export function currentDept(lead) {
  const deptId = STATUS_DEPT[lead?.status];
  return deptId ? DEPARTMENTS[deptId] : null;
}