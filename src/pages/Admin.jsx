// Админ-панель платформы (admin.stroycrm-pro.ru):
// сводка по всем компаниям, карточки компаний, общий журнал событий.
// Вход — логин/пароль администратора платформы (без выбора компании).
import { useEffect, useState } from 'react';
import { api, getToken, setToken, clearToken } from '../api/client.js';

const fmtDate = (s) => {
  if (!s) return '—';
  try {
    return new Date(s).toLocaleString('ru-RU', {
      day: '2-digit', month: '2-digit', year: '2-digit',
      hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return s;
  }
};

const fmtBytes = (n) => {
  if (!n) return '0 Б';
  const units = ['Б', 'КБ', 'МБ', 'ГБ'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
};

function AdminLogin({ onLogged }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = await api('/auth/login', {
        method: 'POST',
        body: { username: username.trim(), password },
      });
      if (!data.user?.platformAdmin) {
        setError('Этому пользователю не выдан доступ админ-панели');
        return;
      }
      setToken(data.token);
      onLogged(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-screen">
      <form className="login-card" onSubmit={submit}>
        <h1 style={{ marginBottom: 4 }}>СтройCRM — Админ</h1>
        <p className="subtitle" style={{ marginBottom: 16 }}>
          Панель платформы admin.stroycrm-pro.ru
        </p>
        <div className="field">
          <label htmlFor="admin-login">Логин</label>
          <input
            id="admin-login"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoFocus
            autoComplete="username"
          />
        </div>
        <div className="field">
          <label htmlFor="admin-pass">Пароль</label>
          <input
            id="admin-pass"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </div>
        {error && <div className="login-error">{error}</div>}
        <button className="btn-primary" type="submit" disabled={busy} style={{ width: '100%' }}>
          {busy ? 'Вход…' : 'Войти'}
        </button>
      </form>
    </div>
  );
}

function StatCards({ overview }) {
  const items = [
    ['Компании', overview.companies, `+${overview.last7d.companies} за 7 дн.`],
    ['Пользователи', overview.users, `+${overview.last7d.users} за 7 дн.`],
    ['Заявки', overview.leads, `+${overview.last7d.leads} за 7 дн.`],
    ['Сметы', overview.estimates, ''],
    ['Закупки', overview.purchases, ''],
    ['Объекты', overview.objects, ''],
    ['Документы', overview.documents, ''],
    ['Фото', overview.photos, ''],
  ];
  return (
    <div className="stats-row">
      {items.map(([title, value, note]) => (
        <div className="stats-card" key={title}>
          <div className="stats-body">
            <div className="stats-subtitle">{title}</div>
            <div style={{ fontSize: 26, fontWeight: 700 }}>{value}</div>
            {note && <div className="stats-note">{note}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}

function CompaniesTab() {
  const [companies, setCompanies] = useState(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    api('/admin/companies').then(setCompanies).catch((e) => setError(e.message));
  }, []);

  const openCompany = async (c) => {
    try {
      setSelected(await api(`/admin/companies/${c.id}`));
    } catch (e) {
      setError(e.message);
    }
  };

  if (error) return <div className="login-error">{error}</div>;
  if (!companies) return <p className="subtitle">Загрузка…</p>;

  return (
    <>
      <div className="table-card">
        <div className="table-head-bar">
          <span className="card-title">Компании платформы</span>
          <span className="stage-badge stage-open">{companies.length} шт.</span>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Компания</th>
                <th>Тариф</th>
                <th>Сотрудники</th>
                <th>Заявки</th>
                <th>Документы</th>
                <th>Хранилище</th>
                <th>Создана</th>
              </tr>
            </thead>
            <tbody>
              {companies.map((c) => (
                <tr key={c.id} className="row-clickable" onClick={() => openCompany(c)}>
                  <td>
                    <div className="td-strong">{c.name}</div>
                    <div className="td-small">{c.modules.length} модулей{c.mailImport ? ' · почта' : ''}</div>
                  </td>
                  <td>
                    <span className={'stage-badge ' + (c.tariff === 'business' ? 'stage-won' : 'stage-open')}>
                      {c.tariff === 'business' ? 'Бизнес' : 'Старт'}
                    </span>
                  </td>
                  <td>{c.users}</td>
                  <td>{c.leads}</td>
                  <td>{c.documents}</td>
                  <td>{fmtBytes(c.storageBytes)}</td>
                  <td className="td-muted">{fmtDate(c.createdAt)}</td>
                </tr>
              ))}
              {!companies.length && (
                <tr><td colSpan={7} className="empty-cell">Компаний пока нет</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selected && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(null); }}
        >
          <div className="modal" style={{ maxWidth: 720, width: '95%' }}>
            <h2 className="modal-title">{selected.company.name}</h2>
            <div className="settings-subtitle">Сотрудники</div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr><th>Имя</th><th>Логин</th><th>Роль</th><th>Админ платформы</th></tr>
                </thead>
                <tbody>
                  {selected.users.map((u) => (
                    <tr key={u.id}>
                      <td className="td-strong">{u.name}</td>
                      <td className="td-muted">{u.username}</td>
                      <td>{u.role}</td>
                      <td>
                        <input
                          type="checkbox"
                          checked={u.platformAdmin}
                          onChange={async (e) => {
                            try {
                              await api(`/admin/users/${u.id}/platform-admin`, {
                                method: 'POST',
                                body: { platformAdmin: e.target.checked },
                              });
                              u.platformAdmin = e.target.checked;
                              setSelected({ ...selected });
                            } catch (err) { alert(err.message); }
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="settings-subtitle">Последние заявки</div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr><th>Тема</th><th>Клиент</th><th>Статус</th><th>Создана</th></tr>
                </thead>
                <tbody>
                  {selected.leads.map((l) => (
                    <tr key={l.id}>
                      <td className="td-strong">{l.title}</td>
                      <td className="td-muted">{l.client || '—'}</td>
                      <td>{l.status}</td>
                      <td className="td-muted">{fmtDate(l.created_at)}</td>
                    </tr>
                  ))}
                  {!selected.leads.length && (
                    <tr><td colSpan={4} className="empty-cell">Заявок нет</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            {selected.mail.length > 0 && (
              <>
                <div className="settings-subtitle">Почтовый ящик</div>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr><th>От кого</th><th>Тема</th><th>Статус</th><th>Дата</th></tr>
                    </thead>
                    <tbody>
                      {selected.mail.map((m) => (
                        <tr key={m.id}>
                          <td className="td-muted">{m.from_addr}</td>
                          <td>{m.subject || '—'}</td>
                          <td>{m.status}</td>
                          <td className="td-muted">{fmtDate(m.created_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            <div className="modal-actions">
              <button className="btn-secondary" onClick={() => setSelected(null)}>Закрыть</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function AuditTab() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/admin/audit').then(setRows).catch((e) => setError(e.message));
  }, []);
  if (error) return <div className="login-error">{error}</div>;
  if (!rows) return <p className="subtitle">Загрузка…</p>;
  return (
    <div className="table-card">
      <div className="table-head-bar">
        <span className="card-title">Журнал событий (последние 100)</span>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr><th>Компания</th><th>Пользователь</th><th>Действие</th><th>Детали</th><th>Дата</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="td-muted">{r.company}</td>
                <td>{r.userName}</td>
                <td><code>{r.action}</code></td>
                <td className="td-muted">{r.details || '—'}</td>
                <td className="td-muted">{fmtDate(r.createdAt)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={5} className="empty-cell">Событий нет</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function Admin() {
  const [me, setMe] = useState(getToken() ? 'checking' : null);
  const [overview, setOverview] = useState(null);
  const [tab, setTab] = useState('overview');
  const [error, setError] = useState('');

  // проверка сохранённой сессии
  useEffect(() => {
    if (me !== 'checking') return;
    api('/me')
      .then((d) => {
        if (d.user?.platformAdmin) setMe(d.user);
        else { clearToken(); setMe(null); }
      })
      .catch(() => { clearToken(); setMe(null); });
  }, [me]);

  useEffect(() => {
    if (!me) return;
    api('/admin/overview')
      .then(setOverview)
      .catch((e) => {
        if (e.status === 401) { clearToken(); setMe(null); }
        else setError(e.message);
      });
  }, [me]);

  if (me === 'checking') {
    return (
      <div className="login-screen">
        <div className="login-card" style={{ textAlign: 'center' }}>
          <h1>СтройCRM — Админ</h1>
          <p className="reg-note">Проверка сессии…</p>
        </div>
      </div>
    );
  }
  if (!me) return <AdminLogin onLogged={setMe} />;

  const uptime = overview
    ? `${Math.floor(overview.uptimeSec / 3600)} ч ${Math.floor((overview.uptimeSec % 3600) / 60)} мин`
    : '…';

  return (
    <div style={{ padding: 24, maxWidth: 1200, margin: '0 auto' }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Админ-панель платформы</h1>
          <p className="subtitle">
            {me.name} · сервер работает {uptime} · uptime API
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            className="btn-secondary"
            onClick={() => setOverview(null) || api('/admin/overview').then(setOverview).catch((e) => setError(e.message))}
          >
            Обновить
          </button>
          <button
            className="btn-secondary"
            onClick={() => { clearToken(); setMe(null); }}
          >
            Выйти
          </button>
        </div>
      </div>

      {error && <div className="login-error">{error}</div>}

      <div className="filter-pills" style={{ marginBottom: 16 }}>
        {[['overview', 'Обзор'], ['companies', 'Компании'], ['audit', 'Журнал событий']].map(([id, title]) => (
          <button
            key={id}
            className={'filter-pill' + (tab === id ? ' active' : '')}
            onClick={() => setTab(id)}
          >
            {title}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        overview
          ? <StatCards overview={overview} />
          : <p className="subtitle">Загрузка сводки…</p>
      )}
      {tab === 'companies' && <CompaniesTab />}
      {tab === 'audit' && <AuditTab />}
    </div>
  );
}