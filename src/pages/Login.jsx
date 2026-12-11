import { useState } from 'react';
import { useAuth } from '../auth/AuthContext.jsx';
import { users } from '../data/users.js';

export default function Login() {
  const { login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const submit = (e) => {
    e.preventDefault();
    if (!login(username, password)) {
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
          <label htmlFor="login-username">Логин</label>
          <input
            id="login-username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="например, ivanov"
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

        <div className="login-hint">
          <div>Демо-аккаунты (пароль у всех <b>demo123</b>):</div>
          {users.map((u) => (
            <code key={u.username}>
              {u.username} — {u.name}
            </code>
          ))}
        </div>
      </form>
    </div>
  );
}