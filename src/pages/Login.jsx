import { useState } from 'react';
import { useAuth } from '../auth/AuthContext.jsx';
import { isNative } from '../api/client.js';
import ApkLink from '../components/ApkLink.jsx';

export default function Login({ onRegister }) {
  const { companies, login } = useAuth();
  const [companyId, setCompanyId] = useState(() => companies[0]?.id || '');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const native = isNative();

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!companyId) return setError('Сначала выберите компанию');
    try {
      await login(companyId, username, password);
    } catch (err) {
      setError(err.message || 'Неверный логин или пароль');
    }
  };

  return (
    <div className="login-screen">
      <form className="login-card" onSubmit={submit}>
        <div className="login-brand">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="20" height="20" rx="4" fill="#050505" />
            <path d="M7 17L17 7V11.5L11.5 17H7Z" fill="#ffffff" />
          </svg>
          <span className="login-brand-name">СтройCRM</span>
        </div>
        <h1>Вход в систему</h1>

        <div className="field">
          <label htmlFor="login-company">Компания</label>
          <select
            id="login-company"
            value={companyId}
            onChange={(e) => {
              setCompanyId(e.target.value);
              setError('');
            }}
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="login-username">Логин</label>
          <input
            id="login-username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="ваш логин"
            autoFocus
          />
        </div>
        <div className="field">
          <label htmlFor="login-password">Пароль</label>
          <input
            id="login-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••"
          />
        </div>

        {native && companies.length === 0 && !error && (
          <div className="login-hint" style={{ marginBottom: 10 }}>
            Список компаний пуст — зарегистрируйте новую компанию.
          </div>
        )}

        {error && <div className="login-error">{error}</div>}

        <button type="submit" className="btn-primary">
          Войти
        </button>

        {onRegister && (
          <button type="button" className="link-btn" onClick={onRegister}>
            Зарегистрировать новую компанию
          </button>
        )}

        <ApkLink />
      </form>
    </div>
  );
}