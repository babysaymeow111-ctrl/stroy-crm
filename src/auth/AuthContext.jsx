import { createContext, useContext, useEffect, useState } from 'react';
import { api, getToken, setToken, clearToken } from '../api/client.js';
import { importLegacyOnce } from '../api/legacyImport.js';
import { canPerm } from '../data/store.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  // ready: начальная проверка сессии завершена (иначе показываем заставку)
  const [ready, setReady] = useState(false);
  const [companies, setCompanies] = useState([]);
  const [user, setUser] = useState(null);
  const [company, setCompany] = useState(null);
  const [employees, setEmployees] = useState([]);

  const refreshCompanies = () =>
    api('/companies').then(setCompanies).catch(() => {});

  const loadEmployees = async () => {
    try {
      setEmployees(await api('/employees'));
    } catch {
      setEmployees([]);
    }
  };

  const applySession = (session) => {
    setToken(session.token);
    setUser(session.user);
    setCompany(session.company);
    if (canPerm(session.user, 'employees')) loadEmployees();
    else setEmployees([]);
  };

  // повторная загрузка сессии: после смены модулей или ролей
  const refreshMe = async () => {
    const me = await api('/me');
    setUser(me.user);
    setCompany(me.company);
    if (canPerm(me.user, 'employees')) await loadEmployees();
    else setEmployees([]);
  };

  // старт: перенос старых данных, список компаний, восстановление сессии по токену
  useEffect(() => {
    (async () => {
      await importLegacyOnce();
      await refreshCompanies();
      if (getToken()) {
        try {
          const me = await api('/me');
          setUser(me.user);
          setCompany(me.company);
          if (canPerm(me.user, 'employees')) await loadEmployees();
        } catch {
          clearToken();
        }
      }
      setReady(true);
    })();
  }, []);

  // вход в конкретную компанию: каждая компания — отдельный экземпляр CRM
  const login = async (companyId, username, password) => {
    const session = await api('/auth/login', {
      method: 'POST',
      body: { companyId, username: String(username).trim().toLowerCase(), password },
    });
    applySession(session);
  };

  const logout = () => {
    clearToken();
    setUser(null);
    setCompany(null);
    setEmployees([]);
  };

  // директор регистрирует компанию и сразу входит как директор
  const registerCompany = async ({ companyName, modules, director }) => {
    const session = await api('/auth/register', {
      method: 'POST',
      body: {
        companyName: companyName.trim(),
        modules,
        director: { ...director, username: director.username.trim().toLowerCase() },
      },
    });
    applySession(session);
    await refreshCompanies();
  };

  const addEmployee = async (employee) => {
    await api('/employees', { method: 'POST', body: employee });
    await loadEmployees();
  };

  const removeEmployee = async (username) => {
    await api('/employees/' + encodeURIComponent(username), { method: 'DELETE' });
    await loadEmployees();
  };

  // смена собственного пароля (обязательна при первом входе нового сотрудника)
  const changePassword = async ({ currentPassword, newPassword }) => {
    await api('/me/password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    });
    setUser((u) => (u ? { ...u, mustChangePassword: false } : u));
  };

  return (
    <AuthContext.Provider
      value={{
        ready,
        user,
        company,
        companies,
        employees,
        login,
        logout,
        registerCompany,
        addEmployee,
        removeEmployee,
        changePassword,
        refreshMe,
        refreshCompanies,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth должен вызываться внутри AuthProvider');
  return ctx;
}