import { NavLink, Route, Routes, useParams, useLocation } from 'react-router-dom';
import { modules } from './modules.js';
import { AuthProvider, useAuth } from './auth/AuthContext.jsx';
import { DEPARTMENTS } from './data/handoff.js';
import Icon from './components/Icon.jsx';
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

function initials(name) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] || '')
    .join('')
    .toUpperCase();
}

function pageTitle(pathname) {
  if (pathname === '/') return 'Главная';
  const id = pathname.replace(/^\/module\//, '');
  if (DEPARTMENTS[id]) return DEPARTMENTS[id].title;
  const mod = modules.find((m) => m.id === id);
  return mod ? mod.title : 'СтройCRM';
}

function Shell() {
  const { user, logout } = useAuth();
  const location = useLocation();
  if (!user) return <Login />;

  return (
    <div className="app">
      <aside className="sidebar" aria-label="Разделы">
        <div>
          <div className="brand">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="2" y="2" width="20" height="20" rx="4" fill="#050505" />
              <path d="M7 17L17 7V11.5L11.5 17H7Z" fill="#ffffff" />
            </svg>
            <span className="brand-name">СтройCRM</span>
          </div>

          <div className="nav-group">
            <div className="nav-label">Отделы</div>
            <ul className="nav-list">
              {modules.map((m) => (
                <li key={m.id}>
                  <NavLink
                    to={m.id === 'dashboard' ? '/' : `/module/${m.id}`}
                    className={({ isActive }) =>
                      'nav-item' + (isActive ? ' active' : '')
                    }
                  >
                    <Icon name={m.icon} />
                    {m.title}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="sidebar-user">
          <div className="avatar">{initials(user.name)}</div>
          <div className="sidebar-user-info">
            <div className="sidebar-user-name">{user.name}</div>
            <div className="sidebar-user-role">{user.role}</div>
          </div>
          <button className="icon-btn" onClick={logout} title="Выйти" aria-label="Выйти">
            <Icon name="logout" />
          </button>
        </div>
      </aside>

      <div className="main-wrap">
        <header className="topbar">
          <div className="topbar-title">{pageTitle(location.pathname)}</div>
          <div className="topbar-actions">
            <div className="avatar">{initials(user.name)}</div>
          </div>
        </header>

        <main className="content">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/module/sales" element={<SalesModule />} />
            <Route path="/module/:moduleId" element={<ModuleRouter />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}

function NotFound() {
  return (
    <div className="placeholder">
      <p>Страница не найдена.</p>
      <p>Такого модуля пока нет в реестре.</p>
    </div>
  );
}