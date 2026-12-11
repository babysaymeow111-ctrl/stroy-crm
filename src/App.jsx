import { NavLink, Route, Routes } from 'react-router-dom';
import { modules } from './modules.js';
import Dashboard from './pages/Dashboard.jsx';
import ModulePage from './pages/ModulePage.jsx';

export default function App() {
  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="sidebar-logo">🏗️ СтройCRM</div>
        <nav className="sidebar-nav">
          {modules.map((m) => (
            <NavLink
              key={m.id}
              to={m.id === 'dashboard' ? '/' : `/module/${m.id}`}
              className={({ isActive }) =>
                'nav-item' + (isActive ? ' nav-item-active' : '')
              }
            >
              <span className="nav-icon">{m.icon}</span>
              <span>{m.title}</span>
            </NavLink>
          ))}
        </nav>
      </aside>
      <main className="content">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/module/:moduleId" element={<ModulePage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
    </div>
  );
}

function NotFound() {
  return (
    <div className="page">
      <h1>Страница не найдена</h1>
      <p>Такого модуля пока нет в реестре.</p>
    </div>
  );
}