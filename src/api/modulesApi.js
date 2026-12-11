// API новых модулей роадмапа: сметы, закупки, объекты.
// api() из client.js сам добавляет префикс /api.
import { api } from './client.js';

// --- сметы ---
export const fetchEstimates = () => api('/estimates');
export const fetchEstimate = (id) => api(`/estimates/${id}`);
export const createEstimate = (body) =>
  api('/estimates', { method: 'POST', body });
export const patchEstimate = (id, body) =>
  api(`/estimates/${id}`, { method: 'PATCH', body });
export const deleteEstimate = (id) =>
  api(`/estimates/${id}`, { method: 'DELETE' });

// --- закупки ---
export const fetchPurchases = () => api('/purchases');
export const createPurchase = (body) =>
  api('/purchases', { method: 'POST', body });
export const patchPurchase = (id, body) =>
  api(`/purchases/${id}`, { method: 'PATCH', body });
export const deletePurchase = (id) =>
  api(`/purchases/${id}`, { method: 'DELETE' });

// --- объекты ---
export const fetchObjects = () => api('/objects');
export const createObject = (body) => api('/objects', { method: 'POST', body });
export const patchObject = (id, body) =>
  api(`/objects/${id}`, { method: 'PATCH', body });
export const deleteObject = (id) => api(`/objects/${id}`, { method: 'DELETE' });