import { useState } from 'react';
import { useAuth } from '../auth/AuthContext.jsx';
import { roleTitle, ROLE_TITLES } from '../data/users.js';
import { modules } from '../modules.js';
import Icon from '../components/Icon.jsx';

const USERNAME_RE = /^[a-z0-9_.-]{3,20}$/i;

// Раздел директора: employees-модуль. Здесь он регистрирует сотрудников
// и выдаёт им роли — роль даёт доступ только к своему отделу.
export default function Employees() {
  const { user, company, employees, addEmployee, removeEmployee } = useAuth();
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');

  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('');

  if (user.role !== 'director') {
    return (
      <div className="placeholder">
        <p>Раздел доступен только директору компании.</p>
      </div>
    );
  }

  // роли = подключённые модули компании + снабжение (всегда доступно)
  const roleOptions = [
    ...(company?.modules || []).filter((id) => ROLE_TITLES[id]),
    ...(ROLE_TITLES.supply && !company?.modules?.includes('supply')
      ? ['supply']
      : []),
  ];

  const openForm = () => {
    setName('');
    setUsername('');
    setPassword('');
    setRole(roleOptions[0] || '');
    setError('');
    setShowForm(true);
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) return setError('Укажите ФИО сотрудника');
    if (!USERNAME_RE.test(username.trim()))
      return setError('Логин: 3–20 символов, латиница, цифры, «_», «-», «.»');
    if (password.length < 4) return setError('Пароль — минимум 4 символа');
    if (!roleOptions.includes(role)) return setError('Выберите роль');
    try {
      await addEmployee({
        name: name.trim(),
        username: username.trim().toLowerCase(),
        password,
        role,
      });
      setShowForm(false);
    } catch (err) {
      setError(err.message);
    }
  };

  const remove = async (emp) => {
    if (!confirm(`Удалить сотрудника ${emp.name} (${emp.username})?`)) return;
    try {
      await removeEmployee(emp.username);
    } catch (err) {
      alert(err.message);
    }
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Сотрудники</h1>
          <p className="subtitle">
            {company?.name} · роль определяет, какой отдел доступен сотруднику
          </p>
        </div>
        <button className="btn-primary" onClick={openForm}>
          <Icon name="plus" />
          Добавить сотрудника
        </button>
      </div>

      <div className="table-card">
        <div className="table-head-bar">
          <span className="card-title">Команда компании</span>
          <span className="stage-badge stage-open">{employees.length} чел.</span>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Сотрудник</th>
                <th>Логин</th>
                <th>Роль</th>
                <th aria-label="Действия" />
              </tr>
            </thead>
            <tbody>
              {employees.map((emp) => (
                <tr key={emp.username}>
                  <td>
                    <div className="td-strong">{emp.name}</div>
                    {emp.username === user.username && (
                      <div className="td-small">это вы</div>
                    )}
                  </td>
                  <td className="td-muted">{emp.username}</td>
                  <td>
                    <span
                      className={
                        'stage-badge ' +
                        (emp.role === 'director' ? 'stage-won' : 'stage-open')
                      }
                    >
                      {roleTitle(emp.role)}
                    </span>
                  </td>
                  <td className="td-actions">
                    {emp.role !== 'director' && (
                      <button
                        className="icon-btn danger"
                        title="Удалить сотрудника"
                        onClick={() => remove(emp)}
                      >
                        <Icon name="trash" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {showForm && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowForm(false);
          }}
        >
          <form className="modal" onSubmit={submit}>
            <h2 className="modal-title">Новый сотрудник</h2>

            <div className="field">
              <label htmlFor="emp-name">ФИО *</label>
              <input
                id="emp-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Иванов Игорь Иванович"
                autoFocus
              />
            </div>
            <div className="field">
              <label htmlFor="emp-username">Логин *</label>
              <input
                id="emp-username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="латиницей, например ivanov"
              />
            </div>
            <div className="field">
              <label htmlFor="emp-password">Пароль *</label>
              <input
                id="emp-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="минимум 4 символа"
              />
            </div>
            <div className="field">
              <label htmlFor="emp-role">Роль (доступ к отделу)</label>
              <select
                id="emp-role"
                value={role}
                onChange={(e) => setRole(e.target.value)}
              >
                {roleOptions.map((id) => {
                  const mod = modules.find((m) => m.id === id);
                  return (
                    <option key={id} value={id}>
                      {mod ? `${mod.title} — ${ROLE_TITLES[id]}` : ROLE_TITLES[id]}
                    </option>
                  );
                })}
              </select>
            </div>

            {error && <div className="login-error">{error}</div>}

            <div className="modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowForm(false)}
              >
                Отмена
              </button>
              <button type="submit" className="btn-primary">
                Добавить
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}