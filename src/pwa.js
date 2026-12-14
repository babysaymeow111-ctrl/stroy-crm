// Перехват стандартного предложения Chrome «Установить веб-приложение».
// Вместо автоматического промпта показываем свой баннер (PwaBanner):
// на Android — скачивание реального APK, на десктопе — установка PWA.
let deferredPrompt = null;
const listeners = new Set();

export function initPwaPrompt() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    for (const fn of listeners) fn();
  });
}

// подписка на «предложение установки стало доступно»; сразу вызывает fn,
// если событие уже было. Возвращает функцию отписки.
export function onPwaPromptAvailable(fn) {
  listeners.add(fn);
  fn();
  return () => listeners.delete(fn);
}

export function canInstallPwa() {
  return deferredPrompt !== null;
}

export function promptInstallPwa() {
  if (!deferredPrompt) return;
  const p = deferredPrompt;
  deferredPrompt = null;
  for (const fn of listeners) fn();
  p.prompt();
}