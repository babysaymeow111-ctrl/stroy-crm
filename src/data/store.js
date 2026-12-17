// Хранилище данных теперь на сервере (см. src/api/client.js).
// Здесь остался только чистый хелпер проверки доступа к модулям
// для интерфейса; на сервере те же правила проверяются в middleware.

// Модули, закреплённые за существующими ролями:
// сметы ведёт бухгалтерия, закупки и объекты — строители.
const MODULE_OWNER = {
  estimates: 'accounting',
  purchases: 'construction',
  objects: 'construction',
};

// Дополнительные роли с доступом (зеркало сервера):
// сметы — продавцы и снабжение; закупки — снабжение;
// календарь объектов — бухгалтерия, юристы, продавцы, снабжение.
const MODULE_EXTRA_ROLES = {
  estimates: ['sales', 'supply'],
  purchases: ['supply'],
  objects: ['accounting', 'legal', 'sales', 'supply'],
};

// Доступ к модулю: директор — везде внутри компании, сотрудник — в своей роли,
// у роли-владельца модуля или в списке дополнительных ролей.
// Если сервер прислал список разрешений (user.perms), используем его:
// так работают свои роли с комбинируемыми разрешениями.
export function canAccess(user, company, moduleId) {
  if (!user || !company) return false;
  if (user.companyId && company.id && user.companyId !== company.id) return false;
  if (!company.modules.includes(moduleId)) return false;
  if (Array.isArray(user.perms)) return user.perms.includes(moduleId);
  if (user.role === 'director') return true;
  if (user.role === moduleId) return true;
  if (MODULE_OWNER[moduleId] === user.role) return true;
  return (MODULE_EXTRA_ROLES[moduleId] || []).includes(user.role);
}

// Доступ к специальному разделу (сотрудники, настройки, автоматизация,
// аналитика): директор всегда, остальные — по разрешению роли.
export function canPerm(user, key) {
  if (!user) return false;
  if (Array.isArray(user.perms)) return user.perms.includes(key);
  return user.role === 'director';
}