import { isNative } from '../api/client.js';
import AndroidIcon from './AndroidIcon.jsx';

// Ссылка для скачивания Android-приложения (APK) с фирменным значком Android
// и ссылка на документацию под ней. В самом приложении (native) не показываем.
export default function ApkLink() {
  if (isNative()) return null;
  return (
    <>
      <a className="apk-link" href="/stroycrm.apk" download="stroycrm.apk">
        <AndroidIcon />
        <span>Скачать приложение для Android</span>
      </a>
      <a className="docs-link" href="/docs/index.html" target="_blank" rel="noopener">
        Документация по использованию
      </a>
    </>
  );
}