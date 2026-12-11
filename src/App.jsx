import { NavLink, Route, Routes, useParams } from 'react-router-dom';
import { modules } from './modules.js';
import { AuthProvider, useAuth } from './auth/AuthContext.jsx';
import { DEPARTMENTS } from './data/handoff.js';
import Dashboard from './pages/Dashboard.jsx';
import ModulePage from './pages/ModulePage.jsx';
import DeptModule from './pages/dept/DeptModule.jsx';
import Login from './pages/Login.jsx';
import SalesModule from './pages/sales/SalesModule.jsx';

// модуль-роутер: отдел с входящими заявками или заглушка
function ModuleRouter() {
  const { moduleId } = useParams();
  if (DEPARTMENTS[moduleId]) return <DeptModule deptId={moduleId} />;
  return <ModulePage />;
}

export default function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  );
}

function Shell() {
  const { user, logout } = useAuth();
  if (!user) return <Login />;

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
        <div className="sidebar-user">
          <div className="sidebar-user-name">👤 {user.name}</div>
          <div className="sidebar-user-role">{user.role}</div>
          <button className="btn btn-block" onClick={logout}>
            Выйти
          </button>
        </div>
      </aside>
      <main className="content">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/module/sales" element={<SalesModule />} />
          <Route path="/module/:moduleId" element={<ModuleRouter />} />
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