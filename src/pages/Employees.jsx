import { useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthContext.jsx';
import { api } from '../api/client.js';
import { roleTitle, ROLE_TITLES } from '../data/users.js';
import { modules, PERM_CHOICES, SPECIAL_PERM_LABELS } from '../modules.js';
import { canPerm } from '../data/store.js';
import Icon from '../components/Icon.jsx';

const USERNAME_RE = /^[a-z0-9_.-]{3,20}$/i;

// Раздел директора: employees-модуль. Здесь он регистрирует сотрудников
// и выдаёт им роли — базовую или свою (комбинация разрешений).
export default function Employees() {
  const { user, company, employees, addEmployee, removeEmployee, refreshMe } =
    useAuth();
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');
  const [customRoles, setCustomRoles] = useState([]);
  const [editing, setEditing] = useState(null); // username редактируемого

  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('');
  const [roleId, setRoleId] = useState('');
  const [force, setForce] = useState(false);

  // свои роли: комбинированные разрешения
  const [roleForm, setRoleForm] = useState({ id: null, name: '', perms: [] });
  const [roleBusy, setRoleBusy] = useState(false);
  const [roleError, setRoleError] = useState('');

  const reloadRoles = () =>
    api('/roles')
      .then(setCustomRoles)
      .catch(() => setCustomRoles([]));

  useEffect(() => {
    reloadRoles();
  }, []);

  if (!canPerm(user, 'employees')) {
    return (
      <div className="placeholder">
        <p>Раздел доступен директору или роли с правом «Сотрудники».</p>
      </div>
    );
  }

  // базовые роли = подключённые модули компании + снабжение (всегда доступно)
  const roleOptions = [
    ...(company?.modules || []).filter((id) => ROLE_TITLES[id]),
    ...(ROLE_TITLES.supply && !company?.modules?.includes('supply')
      ? ['supply']
      : []),
  ];

  // значение селекта роли: базовая роль или своя («custom:<id>»)
  const roleValue = roleId ? 'custom:' + roleId : role;

  const openNew = () => {
    setEditing(null);
    setName('');
    setUsername('');
    setPassword('');
    setRole(roleOptions[0] || '');
    setRoleId('');
    setError('');
    setShowForm(true);
  };

  const openEdit = (emp) => {
    setEditing(emp.username);
    setName(emp.name);
    setUsername(emp.username);
    setPassword('');
    setRole(emp.role);
    setRoleId(emp.roleId || '');
    setForce(!!emp.mustChangePassword);
    setError('');
    setShowForm(true);
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) return setError('Укажите ФИО сотрудника');
    if (!USERNAME_RE.test(username.trim()))
      return setError('Логин: 3–20 символов, латиница, цифры, «_», «-», «.»');
    if (!editing && password.length < 4)
      return setError('Пароль — минимум 4 символа');
    if (editing && password && password.length < 4)
      return setError('Пароль — минимум 4 символа');
    const chosen = roleValue.startsWith('custom:')
      ? { base: roleOptions[0] || 'sales', custom: roleValue.slice(7) }
      : { base: roleValue, custom: '' };
    if (!editing && !roleOptions.includes(chosen.base))
      return setError('Выберите роль');
    try {
      if (editing) {
        const body = {
          name: name.trim(),
          role: chosen.base,
          roleId: chosen.custom || null,
          mustChangePassword: force,
        };
        if (password) body.password = password;
        await api('/employees/' + encodeURIComponent(editing), {
          method: 'PATCH',
          body,
        });
        await refreshMe();
      } else {
        await addEmployee({
          name: name.trim(),
          username: username.trim().toLowerCase(),
          password,
          role: chosen.base,
          roleId: chosen.custom || null,
        });
      }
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

  // ----- свои роли и разрешения -----
  const permLabel = (p) =>
    SPECIAL_PERM_LABELS[p] || modules.find((m) => m.id === p)?.title || p;
  const toggleRolePerm = (p) =>
    setRoleForm((f) => ({
      ...f,
      perms: f.perms.includes(p) ? f.perms.filter((x) => x !== p) : [...f.perms, p],
    }));
  const editRole = (r) => {
    setRoleError('');
    setRoleForm({ id: r.id, name: r.name, perms: [...r.perms] });
  };
  const resetRoleForm = () => {
    setRoleError('');
    setRoleForm({ id: null, name: '', perms: [] });
  };
  const runRole = async (fn) => {
    setRoleBusy(true);
    setRoleError('');
    try {
      await fn();
      await reloadRoles();
    } catch (err) {
      setRoleError(err.message);
    } finally {
      setRoleBusy(false);
    }
  };
  const saveRole = () =>
    runRole(async () => {
      const name = roleForm.name.trim();
      if (!name) throw new Error('Укажите название роли');
      const body = { name, perms: roleForm.perms };
      if (roleForm.id) {
        await api('/roles/' + roleForm.id, { method: 'PATCH', body });
      } else {
        await api('/roles', { method: 'POST', body });
      }
      resetRoleForm();
    });
  const deleteRole = (r) =>
    runRole(async () => {
      await api('/roles/' + r.id, { method: 'DELETE' });
      if (roleForm.id === r.id) resetRoleForm();
    });

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Сотрудники</h1>
          <p className="subtitle">
            {company?.name} · роль определяет, какой отдел доступен сотруднику
          </p>
        </div>
        <button className="btn-primary" onClick={openNew}>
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
                      {emp.roleName || roleTitle(emp.role)}
                    </span>
                    {emp.roleId && !customRoles.some((r) => r.id === emp.roleId) && (
                      <div className="td-small">
                        своя роль не найдена — действуют права базовой роли «
                        {roleTitle(emp.role)}»
                      </div>
                    )}
                  </td>
                  <td className="td-actions">
                    {emp.role !== 'director' && (
                      <>
                        <button
                          className="icon-btn"
                          title="Изменить роль или имя"
                          onClick={() => openEdit(emp)}
                        >
                          <Icon name="settings" />
                        </button>
                        <button
                          className="icon-btn danger"
                          title="Удалить сотрудника"
                          onClick={() => remove(emp)}
                        >
                          <Icon name="trash" />
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="table-card" style={{ marginTop: 20 }}>
        <div className="table-head-bar">
          <span className="card-title">Роли и разрешения</span>
        </div>
        <div className="settings-block">
          <p className="settings-hint">
            Свои роли — любой набор разрешений: отделы и специальные разделы.
            Заготовка «Права директора» включает всё, вплоть до управления
            сотрудниками и настройками; такую роль можно выдать другому человеку
            в форме сотрудника.
          </p>
          {roleError && <div className="login-error" style={{ marginBottom: 8 }}>{roleError}</div>}
          {customRoles.length === 0 && (
            <p className="td-muted">Своих ролей пока нет.</p>
          )}
          {customRoles.map((r) => (
            <div className="integration-row" key={r.id}>
              <span>
                <b>{r.name}</b>{' '}
                <span className="settings-hint">
                  — {r.perms.map(permLabel).join(', ') || 'нет разрешений'}
                </span>
              </span>
              <span>
                <button className="btn-secondary" onClick={() => editRole(r)}>
                  Изменить
                </button>{' '}
                <button
                  className="btn-secondary"
                  disabled={roleBusy}
                  onClick={() => deleteRole(r)}
                >
                  Удалить
                </button>
              </span>
            </div>
          ))}
          <h4 className="settings-subtitle">
            {roleForm.id ? 'Изменение роли' : 'Новая роль'}
          </h4>
          <div className="webhook-add">
            <input
              className="input"
              placeholder="Название роли, например «Прораб»"
              value={roleForm.name}
              onChange={(e) => setRoleForm((f) => ({ ...f, name: e.target.value }))}
            />
            <button
              className="btn-secondary"
              onClick={() => setRoleForm((f) => ({ ...f, perms: [...PERM_CHOICES] }))}
            >
              Права директора
            </button>
          </div>
          <div className="form-grid">
            {PERM_CHOICES.map((p) => (
              <label className="integration-row" key={p}>
                <span>{permLabel(p)}</span>
                <input
                  type="checkbox"
                  checked={roleForm.perms.includes(p)}
                  onChange={() => toggleRolePerm(p)}
                />
              </label>
            ))}
          </div>
          <div className="modal-actions">
            {roleForm.id && (
              <button type="button" className="btn-secondary" onClick={resetRoleForm}>
                Отмена
              </button>
            )}
            <button
              type="button"
              className="btn-primary"
              disabled={roleBusy}
              onClick={saveRole}
            >
              {roleForm.id ? 'Сохранить роль' : 'Создать роль'}
            </button>
          </div>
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
            <h2 className="modal-title">
              {editing ? 'Сотрудник: ' + editing : 'Новый сотрудник'}
            </h2>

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
            {!editing && (
              <div className="field">
                <label htmlFor="emp-username">Логин *</label>
                <input
                  id="emp-username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="латиницей, например ivanov"
                />
              </div>
            )}
            <div className="field">
              <label htmlFor="emp-password">
                {editing ? 'Новый пароль' : 'Пароль *'}
              </label>
              <input
                id="emp-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  editing
                    ? 'оставьте пустым, чтобы сохранить текущий'
                    : 'минимум 4 символа'
                }
              />
            </div>
            {editing && (
              <label className="integration-row">
                <span>
                  <b>Принудительная смена пароля</b>{' '}
                  <span className="settings-hint">
                    — запросить смену пароля при следующем входе
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={force}
                  onChange={(e) => setForce(e.target.checked)}
                />
              </label>
            )}
            <div className="field">
              <label htmlFor="emp-role">Роль (доступ к отделу)</label>
              <select
                id="emp-role"
                value={roleValue}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v.startsWith('custom:')) {
                    setRoleId(v.slice(7));
                    setRole(roleOptions[0] || 'sales');
                  } else {
                    setRoleId('');
                    setRole(v);
                  }
                }}
              >
                {roleOptions.map((id) => {
                  const mod = modules.find((m) => m.id === id);
                  return (
                    <option key={id} value={id}>
                      {mod ? `${mod.title} — ${ROLE_TITLES[id]}` : ROLE_TITLES[id]}
                    </option>
                  );
                })}
                {customRoles.map((r) => (
                  <option key={r.id} value={'custom:' + r.id}>
                    Своя роль: {r.name}
                  </option>
                ))}
              </select>
              <div className="td-small">
                Своя роль создаётся в блоке «Роли и разрешения» ниже: любой набор
                разрешений, вплоть до прав директора.
              </div>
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
                {editing ? 'Сохранить' : 'Добавить'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}