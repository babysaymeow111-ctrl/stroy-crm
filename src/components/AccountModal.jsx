import { useState } from 'react';
import { useAuth } from '../auth/AuthContext.jsx';
import { roleTitle } from '../data/users.js';

// Настройки аккаунта: открываются по клику на аватарку или ФИО в сайдбаре.
// Сотрудник меняет здесь свой пароль (текущий + новый).
export default function AccountModal({ onClose }) {
  const { user, changePassword } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setSaved(false);
    if (next.length < 6) return setError('Новый пароль — минимум 6 символов');
    if (next !== confirm) return setError('Пароли не совпадают');
    if (next === current) return setError('Новый пароль должен отличаться от текущего');
    setBusy(true);
    try {
      await changePassword({ currentPassword: current, newPassword: next });
      setCurrent('');
      setNext('');
      setConfirm('');
      setSaved(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form className="modal" onSubmit={submit} style={{ maxWidth: 420 }}>
        <h2 className="modal-title">Настройки аккаунта</h2>
        <p className="reg-note" style={{ marginTop: 0 }}>
          {user?.name} · логин {user?.username} ·{' '}
          {user?.roleName || roleTitle(user?.role)}
        </p>

        <h4 className="settings-subtitle">Смена пароля</h4>
        <label className="field">
          <span>Текущий пароль</span>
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
        {saved && (
          <p className="settings-hint" style={{ marginTop: 8 }}>
            Пароль сохранён.
          </p>
        )}

        <div className="modal-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Закрыть
          </button>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? 'Сохранение…' : 'Сохранить пароль'}
          </button>
        </div>
      </form>
    </div>
  );
}