import { Link } from 'react-router-dom';
import { modules } from '../modules.js';
import Icon from '../components/Icon.jsx';

// отделы, у которых уже есть функциональность
const READY = new Set(['sales', 'legal', 'accounting', 'construction']);

export default function Dashboard() {
  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Обзор</h1>
          <p className="subtitle">
            Строительная CRM. Выберите отдел — модули находятся в разработке.
          </p>
        </div>
      </div>

      <div className="cards-grid">
        {modules
          .filter((m) => m.id !== 'dashboard')
          .map((m) => (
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
      </div>
    </>
  );
}