import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { modules } from '../modules.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { canAccess } from '../data/store.js';
import { fetchStats } from '../api/leadsApi.js';
import Icon from '../components/Icon.jsx';

// отделы, у которых уже есть функциональность
const READY = new Set([
  'sales',
  'legal',
  'accounting',
  'construction',
  'estimates',
  'purchases',
  'objects',
]);

// человекочитаемые статусы заявок для воронки
const STATUS_TITLES = {
  new: 'Новые',
  work: 'В работе',
  legal: 'У юриста',
  quote: 'Смета',
  contract: 'Договор',
  accounting: 'У бухгалтера',
  construction: 'Строительство',
  done: 'Завершены',
};
const FUNNEL_ORDER = [
  'new', 'work', 'legal', 'quote', 'contract', 'accounting', 'construction', 'done',
];

//CSV-выгрузка для отчётов (открывается в Excel)
function downloadCsv(filename, head, rows) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv =
    '\uFEFF' + [head, ...rows].map((r) => r.map(esc).join(';')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// Аналитика для директора (этап 1 роадмапа): воронка и нагрузка
function DirectorStats() {
  const [stats, setStats] = useState(null);

  useEffect(() => {
    fetchStats().then(setStats).catch(() => {});
    const timer = setInterval(() => {
      fetchStats().then(setStats).catch(() => {});
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  if (!stats) return null;
  const maxCount = Math.max(1, ...FUNNEL_ORDER.map((s) => stats.byStatus[s] || 0));

  return (
    <div className="stats-row">
      <div className="table-card stats-card">
        <div className="table-head-bar">
          <span className="card-title">Воронка заявок</span>
          <span className="stage-badge stage-open">Всего: {stats.total}</span>
        </div>
        <div className="stats-body">
          {FUNNEL_ORDER.filter((s) => stats.byStatus[s] || s === 'new').map((s) => {
            const n = stats.byStatus[s] || 0;
            return (
              <div className="funnel-row" key={s}>
                <span className="funnel-label">{STATUS_TITLES[s] || s}</span>
                <span className="funnel-bar-wrap">
                  <span
                    className="funnel-bar"
                    style={{ width: `${Math.round((n / maxCount) * 100)}%` }}
                  />
                </span>
                <span className="funnel-num">{n}</span>
              </div>
            );
          })}
          <div className="stats-note">
            Средний цикл закрытых заявок: {stats.avgCycleDays != null
              ? `${stats.avgCycleDays} дн.`
              : 'нет закрытых'}
          </div>
        </div>
      </div>

      <div className="table-card stats-card">
        <div className="table-head-bar">
          <span className="card-title">Нагрузка</span>
          <button
            className="btn-secondary"
            title="Выгрузить отчёт в Excel (CSV)"
            onClick={() =>
              downloadCsv(
                'отчёт-нагрузка.csv',
                ['Менеджер', 'Заявок'],
                stats.managerLoad.map((m) => [m.name, m.n])
              )
            }
          >
            Отчёт CSV
          </button>
        </div>
        <div className="stats-body">
          <div className="stats-subtitle">По менеджерам</div>
          {stats.managerLoad.length === 0 && <div className="stats-note">Заявок нет.</div>}
          {stats.managerLoad.map((m) => (
            <div className="funnel-row" key={m.name}>
              <span className="funnel-label">{m.name}</span>
              <span className="funnel-num">{m.n}</span>
            </div>
          ))}
          <div className="stats-subtitle">По отделам (в очереди)</div>
          {stats.deptLoad.length === 0 && <div className="stats-note">Очередь пуста.</div>}
          {stats.deptLoad.map((d) => (
            <div className="funnel-row" key={d.dept}>
              <span className="funnel-label">{d.dept}</span>
              <span className="funnel-num">{d.n}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { user, company } = useAuth();
  const isDirector = user.role === 'director';

  const cards = modules.filter(
    (m) => m.id !== 'dashboard' && canAccess(user, company, m.id)
  );

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Обзор</h1>
          <p className="subtitle">
            {company?.name} · модули, подключённые компании
            {isDirector ? '. Управляйте командой в разделе «Сотрудники».' : '.'}
          </p>
        </div>
      </div>

      {isDirector && <DirectorStats />}

      <div className="cards-grid">
        {cards.map((m) => (
          <Link key={m.id} to={`/module/${m.id}`} className="mod-card">
            <div className="mod-card-icon">
              <Icon name={m.icon} />
            </div>
            <div className="mod-card-title">{m.title}</div>
            <div className="mod-card-desc">{m.description}</div>
            {READY.has(m.id) ? (
              <span className="stage-badge stage-won">Работает</span>
            ) : (
              <span className="stage-badge stage-open">В разработке</span>
            )}
          </Link>
        ))}

        {isDirector && (
          <Link to="/module/employees" className="mod-card">
            <div className="mod-card-icon">
              <Icon name="users" />
            </div>
            <div className="mod-card-title">Сотрудники</div>
            <div className="mod-card-desc">
              Регистрация сотрудников и выдача ролей — доступ к отделам.
            </div>
            <span className="stage-badge stage-won">Работает</span>
          </Link>
        )}
      </div>
    </>
  );
}