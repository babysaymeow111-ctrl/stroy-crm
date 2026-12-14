import { useState } from 'react';
import { useAuth } from '../auth/AuthContext.jsx';
import { modules } from '../modules.js';
import { isNative, getApiBase, setApiBase } from '../api/client.js';
import ApkLink from '../components/ApkLink.jsx';

const USERNAME_RE = /^[a-z0-9_.-]{3,20}$/i;

// Регистрация компании директором: два шага.
// 1) компания + учётная запись директора
// 2) выбор модулей, которые нужны компании
// Каждая компания — отдельный экземпляр CRM (свои сотрудники, роли, заявки).
export default function Register({ onBack }) {
  const { registerCompany } = useAuth();
  const [step, setStep] = useState(1);
  const [error, setError] = useState('');

  const [companyName, setCompanyName] = useState('');
  const [dirName, setDirName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const native = isNative();
  const [serverUrl, setServerUrl] = useState(() => (native ? getApiBase() : ''));

  const selectable = modules.filter((m) => m.id !== 'dashboard');
  const [selected, setSelected] = useState(() => new Set(selectable.map((m) => m.id)));

  const toggle = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const nextStep = (e) => {
    e.preventDefault();
    setError('');
    if (!companyName.trim()) return setError('Укажите название компании');
    if (!dirName.trim()) return setError('Укажите ФИО директора');
    if (!USERNAME_RE.test(username.trim()))
      return setError('Логин: 3–20 символов, латиница, цифры, «_», «-», «.»');
    if (password.length < 4) return setError('Пароль — минимум 4 символа');
    if (password !== password2) return setError('Пароли не совпадают');
    setStep(2);
  };

  const finish = async (e) => {
    e.preventDefault();
    setError('');
    if (selected.size === 0) return setError('Выберите хотя бы один модуль');
    try {
      await registerCompany({
        companyName,
        modules: selectable.filter((m) => selected.has(m.id)).map((m) => m.id),
        director: { name: dirName.trim(), username: username.trim(), password },
      });
      // после регистрации пользователь становится директором — App покажет оболочку
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="login-screen">
      <form
        className="login-card register-card"
        onSubmit={step === 1 ? nextStep : finish}
      >
        <div className="login-brand">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="20" height="20" rx="4" fill="#050505" />
            <path d="M7 17L17 7V11.5L11.5 17H7Z" fill="#ffffff" />
          </svg>
          <span className="login-brand-name">СтройCRM</span>
        </div>

        <div className="reg-steps">
          <span className={'reg-step' + (step === 1 ? ' active' : '')}>1. Компания</span>
          <span className="reg-step-line" />
          <span className={'reg-step' + (step === 2 ? ' active' : '')}>2. Модули</span>
        </div>

        {step === 1 ? (
          <>
            <h1>Регистрация компании</h1>
            <p className="reg-note">
              Вы станете директором: подключите нужные модули и выдайте роли сотрудникам.
            </p>

            {native && (
              <div className="field">
                <label htmlFor="reg-server">Адрес сервера</label>
                <input
                  id="reg-server"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="http://192.168.31.137:3001"
                />
                <div className="reg-note" style={{ marginTop: 6 }}>
                  IP компьютера с сервером в локальной сети; в эмуляторе Android —{' '}
                  <code>http://10.0.2.2:3001</code>. Если список компаний пуст,
                  укажите адрес здесь.
                </div>
                <button
                  type="button"
                  className="link-btn"
                  style={{ marginTop: 6 }}
                  onClick={() => {
                    setApiBase(serverUrl.trim());
                    location.reload();
                  }}
                >
                  Применить адрес и перезагрузить
                </button>
              </div>
            )}

            <div className="field">
              <label htmlFor="reg-company">Название компании</label>
              <input
                id="reg-company"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Например: СтройГрупп"
                autoFocus
              />
            </div>
            <div className="field">
              <label htmlFor="reg-dirname">ФИО директора</label>
              <input
                id="reg-dirname"
                value={dirName}
                onChange={(e) => setDirName(e.target.value)}
                placeholder="Иван Иван Иванович"
              />
            </div>
            <div className="field">
              <label htmlFor="reg-username">Логин директора</label>
              <input
                id="reg-username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="латиницей, например director"
              />
            </div>
            <div className="field">
              <label htmlFor="reg-password">Пароль</label>
              <input
                id="reg-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••"
              />
            </div>
            <div className="field">
              <label htmlFor="reg-password2">Повторите пароль</label>
              <input
                id="reg-password2"
                type="password"
                value={password2}
                onChange={(e) => setPassword2(e.target.value)}
                placeholder="••••••"
              />
            </div>

            {error && <div className="login-error">{error}</div>}

            <button type="submit" className="btn-primary">
              Далее — выбор модулей
            </button>
          </>
        ) : (
          <>
            <h1>Модули компании</h1>
            <p className="reg-note">
              Отметьте отделы, которые нужны компании. Сотрудникам роли выдаются
              только среди этих модулей — остальные можно подключить позже.
            </p>

            <div className="check-list">
              {selectable.map((m) => (
                <label
                  key={m.id}
                  className={'check-row' + (selected.has(m.id) ? ' checked' : '')}
                >
                  <input
                    type="checkbox"
                    checked={selected.has(m.id)}
                    onChange={() => toggle(m.id)}
                  />
                  <span>
                    <span className="check-title">
                      {m.title}
                      {m.price ? <span className="check-price"> + {m.price} ₽/мес</span> : null}
                    </span>
                    <span className="check-desc">{m.description}</span>
                  </span>
                </label>
              ))}
            </div>

            <p className="reg-note">
              Тариф «Старт» (2 990 ₽/мес, до 2 сотрудников, до 100 заявок в месяц,
              1 ГБ) включён.
              {' '}Итого за модули:{' '}
              <b>
                {selectable
                  .filter((m) => selected.has(m.id))
                  .reduce((s, m) => s + (m.price || 0), 0)}{' '}
                ₽/мес
              </b>
              .
            </p>

            {error && <div className="login-error">{error}</div>}

            <div className="modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setError('');
                  setStep(1);
                }}
              >
                Назад
              </button>
              <button type="submit" className="btn-primary">
                Создать компанию
              </button>
            </div>
            {onBack && (
              <button type="button" className="link-btn" onClick={onBack}>
                ← Назад ко входу
              </button>
            )}
          </>
        )}
        {onBack && step === 1 && (
          <button type="button" className="link-btn" onClick={onBack}>
            ← Уже есть компания? Войти
          </button>
        )}

        <ApkLink />
      </form>
    </div>
  );
}