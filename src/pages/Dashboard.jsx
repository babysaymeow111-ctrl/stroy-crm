import { Link } from 'react-router-dom';
import { modules } from '../modules.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { canAccess } from '../data/store.js';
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