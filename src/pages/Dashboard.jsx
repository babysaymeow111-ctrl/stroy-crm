import { Link } from 'react-router-dom';
import { modules } from '../modules.js';

export default function Dashboard() {
  return (
    <div className="page">
      <h1>Обзор</h1>
      <p className="subtitle">
        Строительная CRM. Выберите отдел — модули находятся в разработке.
      </p>
      <div className="cards">
        {modules
          .filter((m) => m.id !== 'dashboard')
          .map((m) => (
            <Link key={m.id} to={`/module/${m.id}`} className="card">
              <div className="card-icon">{m.icon}</div>
              <div className="card-title">{m.title}</div>
              <div className="card-desc">{m.description}</div>
              <div className="card-status">В разработке</div>
            </Link>
          ))}
      </div>
    </div>
  );
}