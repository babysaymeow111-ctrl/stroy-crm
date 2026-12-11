// Справочник статусов заявки и утилиты
export const LEAD_STATUS = [
  { id: 'new', label: 'Новая', icon: '🆕' },
  { id: 'work', label: 'В работе', icon: '⚙️' },
  { id: 'quote', label: 'Смета отправлена', icon: '📄' },
  { id: 'contract', label: 'Договор отправлен', icon: '📝' },
  { id: 'legal', label: 'У юриста', icon: '⚖️' },
  { id: 'accounting', label: 'У бухгалтера', icon: '💰' },
  { id: 'construction', label: 'Строительство', icon: '🏗️' },
  { id: 'done', label: 'Готово', icon: '✅' },
  { id: 'lost', label: 'Проиграна', icon: '❌' },
];

// старые записи: 'won' считаем завершёнными
export function migrateStatus(status) {
  return status === 'won' ? 'done' : status;
}

export function statusInfo(id) {
  return LEAD_STATUS.find((s) => s.id === id) || LEAD_STATUS[0];
}