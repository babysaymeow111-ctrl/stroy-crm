import { useEffect, useState } from 'react';
import { NavLink, Route, Routes, useParams, useLocation } from 'react-router-dom';
import { modules } from './modules.js';
import { AuthProvider, useAuth } from './auth/AuthContext.jsx';
import { DEPARTMENTS } from './data/handoff.js';
import { canAccess, canPerm } from './data/store.js';
import { roleTitle } from './data/users.js';
import Icon from './components/Icon.jsx';
import ChangePasswordModal from './components/ChangePasswordModal.jsx';
import AccountModal from './components/AccountModal.jsx';
import PwaBanner from './components/PwaBanner.jsx';
import ApkLink from './components/ApkLink.jsx';
import NotificationsBell from './components/NotificationsBell.jsx';
import { isNative } from './api/client.js';
import { initPush, stopPush } from './mobile/push.js';
import Dashboard from './pages/Dashboard.jsx';
import ModulePage from './pages/ModulePage.jsx';
import DeptModule from './pages/dept/DeptModule.jsx';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';
import Employees from './pages/Employees.jsx';
import SalesModule from './pages/sales/SalesModule.jsx';
import EstimatesModule from './pages/estimates/EstimatesModule.jsx';
import PurchasesModule from './pages/purchases/PurchasesModule.jsx';
import ObjectsModule from './pages/objects/ObjectsModule.jsx';
import Settings from './pages/Settings.jsx';
import Automation from './pages/Automation.jsx';
import PortalPage from './pages/PortalPage.jsx';
import Analytics from './pages/Analytics.jsx';
import Admin from './pages/Admin.jsx';

// версия приложения — синхронизировать с build.gradle и app-version.json
const APP_VERSION = '1.2';

const NEW_MODULES = {
  estimates: EstimatesModule,
  purchases: PurchasesModule,
  objects: ObjectsModule,
};

// модуль-роутер: сотрудники (директор), отдел с заявками или заглушка
function ModuleRouter() {
  const { moduleId } = useParams();
  const { user, company } = useAuth();

  if (moduleId === 'employees') {
    return canPerm(user, 'employees') ? <Employees /> : <NoAccess />;
  }
  if (moduleId === 'settings') {
    return canPerm(user, 'settings') ? <Settings /> : <NoAccess />;
  }
  if (!company.modules.includes(moduleId)) {
    return (
      <div className="placeholder">
        <p>Модуль «{modules.find((m) => m.id === moduleId)?.title || moduleId}» не подключён к компании.</p>
        <p>Директор может подключить его при регистрации или позже.</p>
      </div>
    );
  }
  if (!canAccess(user, company, moduleId)) return <NoAccess />;

  if (NEW_MODULES[moduleId]) {
    const Comp = NEW_MODULES[moduleId];
    return <Comp />;
  }
  if (DEPARTMENTS[moduleId]) return <DeptModule deptId={moduleId} />;
  return <ModulePage />;
}

function NoAccess() {
  return (
    <div className="placeholder">
      <p>У вас нет доступа к этому модулю.</p>
      <p>Роль определяет, какой отдел доступен. Обратитесь к директору.</p>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <PwaBanner />
      <Shell />
    </AuthProvider>
  );
}

function initials(name) {
  return (name || '')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] || '')
    .join('')
    .toUpperCase();
}

function pageTitle(pathname) {
  if (pathname === '/') return 'Главная';
  const id = pathname.replace(/^\/module\//, '');
  if (id === 'employees') return 'Сотрудники';
  if (id === 'settings') return 'Настройки';
  if (id === 'automation') return 'Автоматизация';
  if (id === 'analytics') return 'Аналитика';
  if (DEPARTMENTS[id]) return DEPARTMENTS[id].title;
  const mod = modules.find((m) => m.id === id);
  return mod ? mod.title : 'СтройCRM';
}

function Shell() {
  const { ready, user, company, companies, logout } = useAuth();
  const location = useLocation();
  const [showRegister, setShowRegister] = useState(false);
  const [showAccount, setShowAccount] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  // публичный портал клиента: доступ без входа в систему
  if (location.pathname.startsWith('/portal/')) {
    return <PortalPage token={decodeURIComponent(location.pathname.slice(8))} />;
  }

  // админ-панель платформы: отдельный поддомен admin.stroycrm-pro.ru
  // (или путь /admin для быстрой проверки с основного домена)
  if (
    window.location.hostname.startsWith('admin.') ||
    location.pathname === '/admin' ||
    location.pathname.startsWith('/admin/')
  ) {
    return <Admin />;
  }

  // при переходе на другую страницу мобильное меню закрывается
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  // push-уведомления на Android: запускаем после входа, глушим при выходе.
  // на тарифах без push (features.push, например «Бизнес») не запускаем
  useEffect(() => {
    if (user && company && isNative() && company.features?.push) initPush();
    if (!user) stopPush();
  }, [user, company]);

  // ждём ответа сервера (проверка сессии, список компаний)
  if (!ready) {
    return (
      <div className="login-screen">
        <div className="login-card" style={{ textAlign: 'center' }}>
          <h1>СтройCRM</h1>
          <p className="reg-note">Загрузка…</p>
        </div>
      </div>
    );
  }

  // нет ни одной компании — только регистрация;
  // есть компании, но пользователь не вошёл — вход с выбором компании
  if (!user || !company) {
    if (companies.length === 0 || showRegister)
      return (
        <Register
          onBack={
            companies.length > 0 ? () => setShowRegister(false) : undefined
          }
        />
      );
    return <Login onRegister={() => setShowRegister(true)} />;
  }

  const navModules = modules.filter(
    (m) => m.id !== 'dashboard' && canAccess(user, company, m.id)
  );

  return (
    <div className="app">
      {user.mustChangePassword && <ChangePasswordModal />}
      {showAccount && <AccountModal onClose={() => setShowAccount(false)} />}
      {menuOpen && (
        <div
          className="sidebar-overlay"
          onClick={() => setMenuOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside
        className={'sidebar' + (menuOpen ? ' open' : '')}
        aria-label="Разделы"
      >
        <div>
          <div className="brand">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="2" y="2" width="20" height="20" rx="4" fill="#050505" />
              <path d="M7 17L17 7V11.5L11.5 17H7Z" fill="#ffffff" />
            </svg>
            <span className="brand-name">СтройCRM</span>
          </div>
          <div className="brand-company">{company.name}</div>

          <div className="nav-group">
            <div className="nav-label">Отделы</div>
            <ul className="nav-list">
              <li>
                <NavLink
                  to="/"
                  end
                  className={({ isActive }) =>
                    'nav-item' + (isActive ? ' active' : '')
                  }
                >
                  <Icon name="dashboard" />
                  Главная
                </NavLink>
              </li>
              {navModules.map((m) => (
                <li key={m.id}>
                  <NavLink
                    to={`/module/${m.id}`}
                    className={({ isActive }) =>
                      'nav-item' + (isActive ? ' active' : '')
                    }
                  >
                    <Icon name={m.icon} />
                    {m.title}
                  </NavLink>
                </li>
              ))}
              {canPerm(user, 'employees') && (
                <li>
                  <NavLink
                    to="/module/employees"
                    className={({ isActive }) =>
                      'nav-item' + (isActive ? ' active' : '')
                    }
                  >
                    <Icon name="users" />
                    Сотрудники
                  </NavLink>
                </li>
              )}
              {canPerm(user, 'automation') && company.features?.automation !== false && (
                <li>
                  <NavLink
                    to="/module/automation"
                    className={({ isActive }) =>
                      'nav-item' + (isActive ? ' active' : '')
                    }
                  >
                    <Icon name="settings" />
                    Автоматизация
                  </NavLink>
                </li>
              )}
              {canPerm(user, 'analytics') && (
                <li>
                  <NavLink
                    to="/module/analytics"
                    className={({ isActive }) =>
                      'nav-item' + (isActive ? ' active' : '')
                    }
                  >
                    <Icon name="file" />
                    Аналитика
                  </NavLink>
                </li>
              )}
              {canPerm(user, 'settings') && (
                <li>
                  <NavLink
                    to="/module/settings"
                    className={({ isActive }) =>
                      'nav-item' + (isActive ? ' active' : '')
                    }
                  >
                    <Icon name="settings" />
                    Настройки
                  </NavLink>
                </li>
              )}
            </ul>
          </div>
        </div>

        {/* ссылка на скачивание APK — над учётной записью */}
        <div className="sidebar-apk">
          <ApkLink />
        </div>

        <div
          className="settings-hint"
          style={{ padding: '4px 16px 0', fontSize: 11 }}
          title="Версия приложения — синхронизируется с сервером при обновлениях"
        >
          СтройCRM {APP_VERSION}
        </div>

        <div className="sidebar-user">
          <button
            className="sidebar-user-id"
            onClick={() => setShowAccount(true)}
            title="Настройки аккаунта"
          >
            <span className="avatar">{initials(user.name)}</span>
            <span className="sidebar-user-info">
              <span className="sidebar-user-name">{user.name}</span>
              <span className="sidebar-user-role">
                {user.roleName || roleTitle(user.role)}
              </span>
            </span>
          </button>
          <button
            className="icon-btn"
            onClick={() => {
              setShowRegister(false);
              logout();
            }}
            title="Выйти"
            aria-label="Выйти"
          >
            <Icon name="logout" />
          </button>
        </div>
      </aside>

      <div className="main-wrap">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="burger"
              aria-label={menuOpen ? 'Закрыть меню' : 'Открыть меню'}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              <span />
              <span />
              <span />
            </button>
            <div className="topbar-title">{pageTitle(location.pathname)}</div>
          </div>
          <div className="topbar-actions">
            <NotificationsBell />
            <div className="avatar">{initials(user.name)}</div>
          </div>
        </header>

        <main className="content">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route
              path="/module/sales"
              element={
                canAccess(user, company, 'sales') ? (
                  <SalesModule />
                ) : (
                  <NoAccess />
                )
              }
            />
            <Route
              path="/module/automation"
              element={
                canPerm(user, 'automation') && company.features?.automation !== false ? (
                  <Automation />
                ) : (
                  <NoAccess />
                )
              }
            />
            <Route
              path="/module/analytics"
              element={canPerm(user, 'analytics') ? <Analytics /> : <NoAccess />}
            />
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