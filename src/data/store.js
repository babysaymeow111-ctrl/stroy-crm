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

// Доступ к модулю: директор — везде внутри компании, сотрудник — в своей роли
// или в роли-владельце модуля.
export function canAccess(user, company, moduleId) {
  if (!user || !company) return false;
  if (user.companyId && company.id && user.companyId !== company.id) return false;
  if (!company.modules.includes(moduleId)) return false;
  if (user.role === 'director') return true;
  return user.role === moduleId || MODULE_OWNER[moduleId] === user.role;
}