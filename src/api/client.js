// HTTP-клиент СтройCRM API: токен в localStorage, JSON everywhere.
const TOKEN_KEY = 'stroycrm:token';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => localStorage.setItem(TOKEN_KEY, t);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

// Базовый запрос: бросает Error с текстом с сервера при !ok.
export async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let res;
  try {
    res = await fetch('/api' + path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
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
  const res = await fetch(`/api/documents/${docId}/file`, {
    headers: { Authorization: 'Bearer ' + (getToken() || '') },
  });
  if (!res.ok) throw new Error('Не удалось скачать файл');
  return URL.createObjectURL(await res.blob());
}