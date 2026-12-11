// Названия ролей. Роль сотрудника = id модуля, к которому он привязан,
// либо 'director' — директор компании (видит все подключённые модули).
export const ROLE_TITLES = {
  director: 'Директор',
  sales: 'Менеджер продаж',
  accounting: 'Бухгалтер',
  legal: 'Юрист',
  construction: 'Строитель',
  quality: 'Специалист по качеству',
  supply: 'Отдел снабжения',
};

export const roleTitle = (role) => ROLE_TITLES[role] || role;

// Демо-сотрудники: создаются при регистрации компании, если выбран
// соответствующий модуль. Пароль у всех demo123 — позже сменим на бэкенде.
export const demoEmployees = [
  { username: 'ivanov', password: 'demo123', name: 'Иванов Игорь', role: 'sales' },
  { username: 'petrova', password: 'demo123', name: 'Петрова Ольга', role: 'sales' },
  { username: 'sidorov', password: 'demo123', name: 'Сидоров Виктор', role: 'sales' },
];