import { createContext, useContext, useState } from 'react';
import {
  listCompanies,
  migrateLegacyCompany,
  loadCompany,
  loadUsers,
  findUser,
  createCompany,
  addEmployee as storeAddEmployee,
  removeEmployee as storeRemoveEmployee,
} from '../data/store.js';

const AUTH_KEY = 'stroycrm:auth';
const AuthContext = createContext(null);

const publicUser = (u) => ({
  companyId: u.companyId,
  username: u.username,
  name: u.name,
  role: u.role,
});

const saveSession = (pub) =>
  localStorage.setItem(AUTH_KEY, JSON.stringify(pub));

export function AuthProvider({ children }) {
  const [companies, setCompanies] = useState(() => {
    migrateLegacyCompany();
    return listCompanies();
  });

  const [user, setUser] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(AUTH_KEY) || 'null');
      if (saved && saved.companyId) {
        // аккаунт действует, только если компания и пользователь на месте
        const found = loadUsers(saved.companyId).find(
          (u) => u.username === saved.username
        );
        if (found) return publicUser(found);
      }
    } catch {
      /* повреждённые данные — игнорируем */
    }
    return null;
  });

  // счётчик для перерендера после изменения списка сотрудников
  const [usersVersion, setUsersVersion] = useState(0);
  void usersVersion;

  // компания, внутри которой работает текущий пользователь
  const company = user ? loadCompany(user.companyId) : null;
  const employees = user ? loadUsers(user.companyId) : [];

  const enter = (found) => {
    const pub = publicUser(found);
    saveSession(pub);
    setUser(pub);
    return pub;
  };

  // вход в конкретную компанию: каждая компания — отдельный экземпляр CRM
  const login = (companyId, username, password) => {
    const found = findUser(companyId, username.trim().toLowerCase(), password);
    return found ? !!enter(found) : false;
  };

  const logout = () => {
    localStorage.removeItem(AUTH_KEY);
    setUser(null);
  };

  // директор регистрирует компанию и сразу входит как директор
  const registerCompany = ({ companyName, modules, director }) => {
    const clean = {
      ...director,
      username: director.username.trim().toLowerCase(),
    };
    const c = createCompany({
      companyName: companyName.trim(),
      modules,
      director: clean,
    });
    setCompanies(listCompanies());
    enter({ ...clean, role: 'director', companyId: c.id });
    return c;
  };

  const addEmployee = (employee) => {
    if (!user) return false;
    const ok = storeAddEmployee({
      ...employee,
      companyId: user.companyId,
      username: employee.username.trim().toLowerCase(),
    });
    if (ok) setUsersVersion((v) => v + 1);
    return ok;
  };

  const removeEmployee = (username) => {
    if (!user) return;
    storeRemoveEmployee(user.companyId, username);
    setUsersVersion((v) => v + 1);
    if (user.username === username) logout();
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        company,
        companies,
        employees,
        login,
        logout,
        registerCompany,
        addEmployee,
        removeEmployee,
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