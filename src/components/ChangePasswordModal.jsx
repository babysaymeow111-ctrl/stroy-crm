import { useState } from 'react';
import { useAuth } from '../auth/AuthContext.jsx';

// Блокирующее окно: новый сотрудник обязан сменить пароль при первом входе.
export default function ChangePasswordModal() {
  const { user, changePassword } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (next.length < 6) return setError('Новый пароль — минимум 6 символов');
    if (next !== confirm) return setError('Пароли не совпадают');
    if (next === current) return setError('Новый пароль должен отличаться от текущего');
    setBusy(true);
    try {
      await changePassword({ currentPassword: current, newPassword: next });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" style={{ zIndex: 2000 }}>
      <form className="modal" onSubmit={submit} style={{ maxWidth: 420 }}>
        <h2 className="modal-title">Смена пароля</h2>
        <p className="reg-note" style={{ marginTop: 0 }}>
          {user?.name}, первый вход — задайте надёжный пароль, который будете
          использовать дальше.
        </p>
        <label className="field">
          <span>Текущий пароль (выдан директором)</span>
          <input
            type="password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            autoFocus
            required
          />
        </label>
        <label className="field">
          <span>Новый пароль (минимум 6 символов)</span>
          <input
            type="password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>Повторите новый пароль</span>
          <input
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            required
          />
        </label>
        {error && <div className="login-error">{error}</div>}
        <div className="modal-actions">
          <button className="btn-primary" type="submit" disabled={busy}>
            {busy ? 'Сохранение…' : 'Сохранить пароль'}
          </button>
        </div>
      </form>
    </div>
  );
}