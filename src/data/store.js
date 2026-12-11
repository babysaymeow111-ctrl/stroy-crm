// Хранилище данных теперь на сервере (см. src/api/client.js).
// Здесь остался только чистый хелпер проверки доступа к модулям
// для интерфейса; на сервере те же правила проверяются в middleware.

// Доступ к модулю: директор — везде внутри компании, сотрудник — только в своей роли.
export function canAccess(user, company, moduleId) {
  if (!user || !company) return false;
  if (user.companyId && company.id && user.companyId !== company.id) return false;
  if (user.role === 'director') return company.modules.includes(moduleId);
  return user.role === moduleId && company.modules.includes(moduleId);
}