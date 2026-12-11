import { createContext, useContext, useState } from 'react';
import { findUser, users } from '../data/users.js';

const AUTH_KEY = 'stroycrm:auth';
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(AUTH_KEY) || 'null');
      if (saved) {
        // проверяем, что аккаунт всё ещё существует
        return users.find((u) => u.username === saved.username) || null;
      }
    } catch {
      /* повреждённые данные — игнорируем */
    }
    return null;
  });

  const login = (username, password) => {
    const found = findUser(username.trim().toLowerCase(), password);
    if (found) {
      const publicUser = { username: found.username, name: found.name, role: found.role };
      localStorage.setItem(AUTH_KEY, JSON.stringify(publicUser));
      setUser(publicUser);
      return true;
    }
    return false;
  };

  const logout = () => {
    localStorage.removeItem(AUTH_KEY);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth должен вызываться внутри AuthProvider');
  return ctx;
}