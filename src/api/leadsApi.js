// Доступ к заявкам и документам через API.
import { api } from './client.js';
import { migrateStatus } from '../pages/sales/leadStatus.jsx';

// приведение ответа сервера к форме, которую ждут компоненты
export const mapLead = (l) => ({
  id: l.id,
  ownerUsername: l.owner,
  ownerName: l.ownerName || l.owner,
  deadline: l.deadline || '',
  title: l.title,
  client: l.client,
  phone: l.phone,
  object: l.object,
  comment: l.comment,
  status: migrateStatus(l.status),
  docCount: l.docCount || 0,
  createdAt: l.createdAt,
  updatedAt: l.updatedAt,
});

export const fetchLeads = async () => (await api('/leads')).map(mapLead);

export const createLeadApi = (data) =>
  api('/leads', { method: 'POST', body: data }).then(mapLead);

export const patchLead = (id, patch) =>
  api('/leads/' + encodeURIComponent(id), { method: 'PATCH', body: patch }).then(mapLead);

export const deleteLeadApi = (id) =>
  api('/leads/' + encodeURIComponent(id), { method: 'DELETE' });

// быстрый ввод: текст письма/звонка → черновик заявки (роадмап 2.0)
export const quickDraft = (text) =>
  api('/leads/quick', { method: 'POST', body: { text } });

// массовая смена статуса выбранных заявок
export const bulkUpdate = (ids, status, notifyOwners) =>
  api('/leads/bulk', { method: 'POST', body: { ids, status, notifyOwners } });

// пакетное удаление выбранных заявок
export const bulkDelete = (ids) =>
  api('/leads/bulk-delete', { method: 'POST', body: { ids } });

// автопакет документов по заявке (роадмап 2.0)
export const docPack = (leadId) =>
  api(`/leads/${encodeURIComponent(leadId)}/doc-pack`, { method: 'POST' });

export const fetchDocs = (leadId) =>
  api(`/leads/${encodeURIComponent(leadId)}/documents`);

export const fetchHistory = (leadId) =>
  api(`/leads/${encodeURIComponent(leadId)}/history`);

export const fetchComments = (leadId) =>
  api(`/leads/${encodeURIComponent(leadId)}/comments`);

export const addComment = (leadId, text) =>
  api(`/leads/${encodeURIComponent(leadId)}/comments`, { method: 'POST', body: { text } });

export const fetchNotifications = () => api('/notifications');

export const markNotificationsRead = (ids) =>
  api('/notifications/read', { method: 'POST', body: { ids } });

export const fetchStats = () => api('/stats');

export const uploadDoc = (leadId, doc) =>
  api(`/leads/${encodeURIComponent(leadId)}/documents`, { method: 'POST', body: doc });

export const attachDocByPath = (leadId, path) =>
  api(`/leads/${encodeURIComponent(leadId)}/documents/by-path`, { method: 'POST', body: { path } });

// Кнопка «Прикрепить файл»: сервер открывает окно выбора файла Windows
export const pickFile = (leadId) =>
  api('/pick-file', { method: 'POST', body: { leadId } });

export const deleteDoc = (leadId, docId) =>
  api(`/leads/${encodeURIComponent(leadId)}/documents/${encodeURIComponent(docId)}`, {
    method: 'DELETE',
  });

// показать/скрыть документ на портале клиента
export const setDocVisible = (leadId, docId, visible) =>
  api(`/leads/${encodeURIComponent(leadId)}/documents/${encodeURIComponent(docId)}/client-visible`, {
    method: 'PATCH',
    body: { visible },
  });

// File → data URL (для отправки на сервер)
export const readFileAsDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });