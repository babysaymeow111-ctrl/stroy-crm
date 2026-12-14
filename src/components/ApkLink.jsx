import { isNative } from '../api/client.js';
import AndroidIcon from './AndroidIcon.jsx';

// Ссылка для скачивания Android-приложения (APK) с фирменным значком Android.
// В самом приложении (native) не показываем — APK там не нужен.
export default function ApkLink() {
  if (isNative()) return null;
  return (
    <a className="apk-link" href="/stroycrm.apk" download="stroycrm.apk">
      <AndroidIcon />
      <span>Скачать приложение для Android</span>
    </a>
  );
}