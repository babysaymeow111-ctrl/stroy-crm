// Справочники отделов и низкоуровневые утилиты хранилища.
// Пока нет сервера — всё в localStorage этого же браузера.
// Единое хранилище заявок — src/data/leads.js.

export const DEPARTMENTS = {
  legal: {
    id: 'legal',
    title: 'Юристы',
    icon: '⚖️',
    desc: 'Договоры, претензии, разрешения на строительство.',
  },
  accounting: {
    id: 'accounting',
    title: 'Бухгалтерия',
    icon: '💰',
    desc: 'Счета, платежи, бюджеты проектов.',
  },
  construction: {
    id: 'construction',
    title: 'Строители',
    icon: '🏗️',
    desc: 'Объекты, графики работ, задачи.',
  },
};

// статус заявки → отдел, в котором она сейчас находится
export const STATUS_DEPT = {
  legal: 'legal',
  accounting: 'accounting',
  construction: 'construction',
};

// ключи старых хранилищ (нужны для миграции)
export const deptKey = (deptId) => `stroycrm:dept:${deptId}`;
export const managerKey = (username) => `stroycrm:sales:${username}`;

export function readJson(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key) || JSON.stringify(fallback));
  } catch {
    return fallback;
  }
}

export function writeJson(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}