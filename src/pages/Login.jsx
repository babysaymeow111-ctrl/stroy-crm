import { useState } from 'react';
import { useAuth } from '../auth/AuthContext.jsx';
import { loadUsers } from '../data/store.js';

export default function Login({ onRegister }) {
  const { companies, login } = useAuth();
  const [companyId, setCompanyId] = useState(() => companies[0]?.id || '');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const company = companies.find((c) => c.id === companyId);

  // подсказка только пока в компании остались демо-аккаунты с demo123
  const demoAccounts = company
    ? loadUsers(company.id).filter((u) => u.password === 'demo123')
    : [];

  const submit = (e) => {
    e.preventDefault();
    if (!companyId) return setError('Сначала выберите компанию');
    if (!login(companyId, username, password)) {
      setError('Неверный логин или пароль');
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

        {error && <div className="login-error">{error}</div>}

        <button type="submit" className="btn-primary">
          Войти
        </button>

        {demoAccounts.length > 0 && (
          <div className="login-hint">
            <div>
              Демо-аккаунты (пароль у всех <b>demo123</b>):
            </div>
            {demoAccounts.map((u) => (
              <code key={u.username}>
                {u.username} — {u.name}
              </code>
            ))}
          </div>
        )}

        {onRegister && (
          <button type="button" className="link-btn" onClick={onRegister}>
            Зарегистрировать новую компанию
          </button>
        )}
      </form>
    </div>
  );
}