// Мультитенантное хранилище: каждая компания — отдельный «экземпляр» CRM.
// Компания:  { id, name, modules: [id], createdAt }
// Сотрудник: { companyId, username, password, name, role } — role 'director' или id модуля.
// Всё в localStorage (сервера пока нет), но данные изолированы по companyId.

import { readJson, writeJson } from './handoff.js';
import { demoEmployees } from './users.js';

export const COMPANIES_KEY = 'stroycrm:companies';
export const USERS_KEY = 'stroycrm:users';
export const LEGACY_COMPANY_KEY = 'stroycrm:company';
export const LEGACY_USERS_KEY = 'stroycrm:users';

export const listCompanies = () => readJson(COMPANIES_KEY, []);

export function saveCompanies(list) {
  writeJson(COMPANIES_KEY, list);
}

export const loadCompany = (id) =>
  listCompanies().find((c) => c.id === id) || null;

// ——— миграция старой однокомпонентной схемы ———
// старый ключ stroycrm:company (объект) → companies[0] + companyId у сотрудников
export function migrateLegacyCompany() {
  const legacy = localStorage.getItem(LEGACY_COMPANY_KEY);
  if (!legacy) return;
  localStorage.removeItem(LEGACY_COMPANY_KEY);
  if (listCompanies().length > 0) return;

  try {
    const old = JSON.parse(legacy);
    if (!old || !old.name) return;
    const id = crypto.randomUUID();
    const company = {
      id,
      name: old.name,
      modules: Array.isArray(old.modules) ? old.modules : [],
      createdAt: old.createdAt || new Date().toISOString(),
    };
    saveCompanies([company]);

    const oldUsers = readJson(LEGACY_USERS_KEY, []);
    const users = oldUsers.map((u) => ({ ...u, companyId: id }));
    writeJson(USERS_KEY, users);

    // старые заявки тоже относим к этой компании
    const leads = readJson('stroycrm:leads', []);
    if (leads.length > 0) {
      writeJson(
        'stroycrm:leads',
        leads.map((l) => (l.companyId ? l : { ...l, companyId: id }))
      );
    }
  } catch {
    /* повреждённые данные — игнорируем */
  }
}

// ——— сотрудники ———

export const loadUsers = (companyId) =>
  readJson(USERS_KEY, []).filter((u) => u.companyId === companyId);

export function saveUsers(users) {
  writeJson(USERS_KEY, users);
}

export function findUser(companyId, username, password) {
  return (
    loadUsers(companyId).find(
      (u) => u.username === username && u.password === password
    ) || null
  );
}

// Директор регистрирует компанию: создаёт запись, аккаунт директора
// и демо-сотрудников для выбранных модулей.
export function createCompany({ companyName, modules, director }) {
  const company = {
    id: crypto.randomUUID(),
    name: companyName,
    modules,
    createdAt: new Date().toISOString(),
  };
  saveCompanies([...listCompanies(), company]);

  const users = [{ ...director, companyId: company.id, role: 'director' }];
  for (const demo of demoEmployees) {
    if (modules.includes(demo.role))
      users.push({ ...demo, companyId: company.id });
  }
  const all = readJson(USERS_KEY, []);
  saveUsers([...all, ...users]);
  return company;
}

// Добавить сотрудника. Возвращает false, если логин занят в этой компании.
export function addEmployee(employee) {
  const all = readJson(USERS_KEY, []);
  if (
    all.some(
      (u) => u.companyId === employee.companyId && u.username === employee.username
    )
  )
    return false;
  saveUsers([...all, employee]);
  return true;
}

export function removeEmployee(companyId, username) {
  saveUsers(
    readJson(USERS_KEY, []).filter(
      (u) => !(u.companyId === companyId && u.username === username)
    )
  );
}

// Удалить компанию вместе с сотрудниками и заявками
export function removeCompany(companyId) {
  saveCompanies(listCompanies().filter((c) => c.id !== companyId));
  saveUsers(readJson(USERS_KEY, []).filter((u) => u.companyId !== companyId));
  const leads = readJson('stroycrm:leads', []).filter(
    (l) => l.companyId !== companyId
  );
  writeJson('stroycrm:leads', leads);
}

// Доступ к модулю: директор — везде внутри компании, сотрудник — только в своей роли.
export function canAccess(user, company, moduleId) {
  if (!user || !company) return false;
  if (user.companyId && company.id && user.companyId !== company.id) return false;
  if (user.role === 'director') return company.modules.includes(moduleId);
  return user.role === moduleId && company.modules.includes(moduleId);
}