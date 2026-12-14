// HTTP-клиент СтройCRM API: токен в localStorage, JSON everywhere.
import { Capacitor } from '@capacitor/core';

const TOKEN_KEY = 'stroycrm:token';
const API_BASE_KEY = 'stroycrm:apiBase';
// Для Android-эмулятора 10.0.2.2 — это localhost хост-машины; на реальном
// устройстве адрес сервера задаётся в настройках (IP компьютера в сети).
const DEFAULT_NATIVE_BASE = 'http://10.0.2.2:3001';

export const isNative = () => Capacitor.isNativePlatform();

// Базовый URL API: в браузере — относительный (proxy/тот же сервер),
// в мобильном приложении — абсолютный, настраиваемый.
export const getApiBase = () => {
  if (!isNative()) return '';
  return localStorage.getItem(API_BASE_KEY) || DEFAULT_NATIVE_BASE;
};
export const setApiBase = (url) => {
  const clean = String(url || '').trim().replace(/\/+$/, '');
  if (clean) localStorage.setItem(API_BASE_KEY, clean);
  else localStorage.removeItem(API_BASE_KEY);
};

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => localStorage.setItem(TOKEN_KEY, t);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

// Базовый запрос: бросает Error с текстом с сервера при !ok.
export async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  // сервер использует этот заголовок, чтобы ограничить доступ из
  // Android-приложения на тарифах без app (например, на «Старте»)
  if (isNative()) headers['X-Client'] = 'android';

  let res;
  try {
    // таймаут: на реальном телефоне недоступный сервер не должен
    // подвешивать экран навсегда (AbortController, 8 секунд)
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      res = await fetch(getApiBase() + '/api' + path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  } catch {
    const err = new Error('Сервер недоступен. Запустите API (npm run dev в папке server).');
    err.network = true;
    throw err;
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    /* пустой ответ */
  }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Ошибка запроса (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Скачать документ с авторизацией → object URL для временной ссылки.
export async function docFileUrl(docId) {
  const res = await fetch(`${getApiBase()}/api/documents/${docId}/file`, {
    headers: {
      Authorization: 'Bearer ' + (getToken() || ''),
      ...(isNative() ? { 'X-Client': 'android' } : {}),
    },
  });
  if (!res.ok) throw new Error('Не удалось скачать файл');
  return URL.createObjectURL(await res.blob());
}

// Загрузить фото с авторизацией → object URL для превью.
export async function photoFileUrl(photoId) {
  const res = await fetch(`${getApiBase()}/api/photos/${photoId}/file`, {
    headers: {
      Authorization: 'Bearer ' + (getToken() || ''),
      ...(isNative() ? { 'X-Client': 'android' } : {}),
    },
  });
  if (!res.ok) throw new Error('Не удалось загрузить фото');
  return URL.createObjectURL(await res.blob());
}