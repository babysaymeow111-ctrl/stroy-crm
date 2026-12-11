// Демо-аккаунты сотрудников. Пока нет сервера — здесь.
// Пароли в открытом виде: это каркас, позже уйдём на бэкенд.
export const users = [
  { username: 'ivanov', password: 'demo123', name: 'Иванов Игорь', role: 'Менеджер продаж' },
  { username: 'petrova', password: 'demo123', name: 'Петрова Ольга', role: 'Менеджер продаж' },
  { username: 'sidorov', password: 'demo123', name: 'Сидоров Виктор', role: 'Менеджер продаж' },
];

export function findUser(username, password) {
  return (
    users.find(
      (u) => u.username === username && u.password === password
    ) || null
  );
}