import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { isNative } from '../api/client.js';
import { canInstallPwa, promptInstallPwa, onPwaPromptAvailable } from '../pwa.js';
import AndroidIcon from './AndroidIcon.jsx';

const DISMISS_KEY = 'stroycrm-pwa-banner-dismissed';

// Баннер вместо стандартного промпта Chrome:
// на Android предлагаем скачать реальный APK (в веб-приложении не работают
// push-уведомления), на десктопе — установить веб-приложение.
export default function PwaBanner() {
  const [available, setAvailable] = useState(false);
  const [dismissed, setDismissed] = useState(
    () => localStorage.getItem(DISMISS_KEY) === '1'
  );
  const android = /Android/i.test(navigator.userAgent);
  const location = useLocation();
  // клиентскому порталу не нужны упоминания приложения, apk и pwa
  const isPortal = location.pathname.startsWith('/portal/');

  useEffect(
    () => onPwaPromptAvailable(() => setAvailable(canInstallPwa())),
    []
  );

  if (isNative() || isPortal || dismissed || !available) return null;

  const dismiss = () => {
    setDismissed(true);
    localStorage.setItem(DISMISS_KEY, '1');
  };

  return (
    <div className="pwa-banner" role="dialog" aria-label="Установка СтройCRM">
      {android ? (
        <>
          <AndroidIcon width="26" height="26" />
          <span className="pwa-text">
            Есть приложение для Android — с ним работают push-уведомления.
          </span>
          <a className="pwa-action" href="/stroycrm.apk" download="stroycrm.apk">
            Скачать APK
          </a>
          <a className="pwa-docs" href="/docs/index.html" target="_blank" rel="noopener">
            Документация
          </a>
        </>
      ) : (
        <>
          <span className="pwa-text">Установить СтройCRM как приложение?</span>
          <button
            type="button"
            className="pwa-action"
            onClick={promptInstallPwa}
          >
            Установить
          </button>
        </>
      )}
      <button
        type="button"
        className="pwa-close"
        onClick={dismiss}
        aria-label="Закрыть"
      >
        ×
      </button>
    </div>
  );
}