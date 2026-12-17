// Чистые хелперы заявок. Данные приходят с сервера (src/api/leadsApi.js)
// в форме: { id, ownerUsername, ownerName, title, client, phone, object,
//            comment, status, docCount, createdAt, updatedAt }.
//
// Права:
//  - директор видит и редактирует все заявки компании;
//  - продавец видит только свои заявки и их статусы;
//  - заявка «у отдела» (legal/accounting/construction): редактировать могут
//    только сотрудники этого отдела и её владелец (продавец);
//  - документы (pdf/excel/word) прикрепляют юристы и бухгалтеры (+ директор).
//
// Те же права проверяются на сервере — здесь только для интерфейса.

import { DEPARTMENTS, STATUS_DEPT } from './handoff.js';

// лимит одного файла (сервер тоже проверяет)
export const DOC_MAX_SIZE = 2 * 1024 * 1024;
// BIMx-прогулки и 3D-модели бывают тяжёлыми — для них отдельный лимит
export const DOC_MAX_SIZE_BIG = 150 * 1024 * 1024;
export const DOC_ACCEPT = '.pdf,.xls,.xlsx,.doc,.docx,.bimx,.glb,.dae,.zip';
export const maxDocSizeFor = (name) =>
  /\.(bimx|glb|dae|zip)$/i.test(String(name || '')) ? DOC_MAX_SIZE_BIG : DOC_MAX_SIZE;

export function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' Б';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' КБ';
  return (bytes / (1024 * 1024)).toFixed(1) + ' МБ';
}

// ——— права ———

// может ли пользователь редактировать заявку
export function canEditLead(lead, user) {
  if (!user || !lead) return false;
  if (Array.isArray(user.perms)) {
    if (user.perms.includes('manage_leads')) return true;
    if (lead.ownerUsername === user.username) return true;
    return !!user.role && STATUS_DEPT[lead.status] === user.role;
  }
  if (user.role === 'director') return true;
  if (lead.ownerUsername === user.username) return true;
  // заявка «у отдела» — её сотрудники тоже могут редактировать
  return !!user.role && STATUS_DEPT[lead.status] === user.role;
}

// документы прикрепляют юристы, бухгалтеры и директор
export function canUploadDocs(user) {
  if (!user) return false;
  if (Array.isArray(user.perms)) return user.perms.includes('documents');
  return user.role === 'director' || user.role === 'legal' || user.role === 'accounting';
}

// что видит продавец: только свои заявки; директор — все
export function leadsForSales(leads, user) {
  if (!user) return [];
  if (Array.isArray(user.perms)) {
    // просмотр всех заявок — привилегия директора
    if (user.perms.includes('director')) return leads;
    return leads.filter((l) => l.ownerUsername === user.username);
  }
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