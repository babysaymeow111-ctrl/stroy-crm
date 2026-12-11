// Push-уведомления для Android-приложения (Capacitor).
//
// Два канала:
// 1. FCM (@capacitor/push-notifications) — работает, если в проекте Firebase
//    настроен google-services.json; токен устройства регистрируется на сервере
//    (POST /api/push/register), сервер шлёт push через FCM HTTP v1.
// 2. Локальные уведомления по опросу /api/notifications — работают всегда,
//    даже без Firebase: новые события по заявкам показываются системным
//    уведомлением Android.
import { PushNotifications } from '@capacitor/push-notifications';
import { LocalNotifications } from '@capacitor/local-notifications';
import { api, isNative, getToken } from '../api/client.js';

const SEEN_KEY = 'stroycrm:pushSeen';
const POLL_MS = 45_000;
let started = false;
let pollTimer = null;

function showLocal(title, body, id) {
  LocalNotifications.schedule({
    notifications: [
      {
        id: typeof id === 'number' ? id : Math.floor(Math.random() * 1e9),
        title,
        body,
        smallIcon: 'ic_stat_icon_config_sample',
      },
    ],
  }).catch(() => {});
}

function getSeen() {
  try {
    return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'));
  } catch {
    return new Set();
  }
}

function setSeen(set) {
  localStorage.setItem(SEEN_KEY, JSON.stringify([...set].slice(-200)));
}

// Опрос сервера: новые уведомления → системное уведомление Android.
async function pollNotifications() {
  if (!getToken()) return;
  let items;
  try {
    items = await api('/notifications');
  } catch {
    return; // сервер недоступен — попробуем в следующий раз
  }
  const seen = getSeen();
  const fresh = items.filter((n) => !seen.has(n.id) && !n.read);
  if (seen.size === 0 && items.length) {
    // первый запуск — запоминаем текущие, не показывая задним числом
    setSeen(new Set(items.map((n) => n.id)));
    return;
  }
  for (const n of fresh.slice(0, 5)) {
    showLocal('СтройCRM', n.text, undefined);
  }
  if (fresh.length) setSeen(new Set([...seen, ...fresh.map((n) => n.id)]));
}

function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollNotifications();
  pollTimer = setInterval(pollNotifications, POLL_MS);
}

// Вызывается один раз после входа в приложение на нативной платформе.
export async function initPush() {
  if (started || !isNative()) return;
  started = true;

  try {
    await PushNotifications.requestPermissions();
  } catch {
    /* плагин недоступен — продолжаем с локальными уведомлениями */
  }
  try {
    await LocalNotifications.requestPermissions();
  } catch {
    /* то же самое */
  }

  // FCM: регистрация и показ входящих как локальных (foreground-display).
  try {
    PushNotifications.addListener('pushNotificationReceived', (n) => {
      showLocal(n.title || 'СтройCRM', n.body || '', n.id);
    });
    await PushNotifications.register();
    PushNotifications.addListener('registration', async (t) => {
      try {
        await api('/push/register', { method: 'POST', body: { token: t.value } });
      } catch {
        /* сервер недоступен — токен потеряется, не критично */
      }
    });
  } catch {
    // Firebase не настроен (нет google-services.json) — молча работаем
    // на опросе /api/notifications.
  }

  startPolling();
}

// Сброс при выходе из аккаунта.
export function stopPush() {
  started = false;
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}