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
        <div className="login-logo">🏗️ СтройCRM</div>
        <h1>Вход в систему</h1>
        <label className="field">
          <span>Логин</span>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="например, ivanov"
            autoFocus
          />
        </label>
        <label className="field">
          <span>Пароль</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••"
          />
        </label>
        {error && <div className="login-error">{error}</div>}
        <button type="submit" className="btn btn-primary">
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