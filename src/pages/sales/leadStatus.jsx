// Справочник статусов заявки и утилиты
export const LEAD_STATUS = [
  { id: 'new', label: 'Новая', icon: '🆕' },
  { id: 'work', label: 'В работе', icon: '⚙️' },
  { id: 'quote', label: 'Смета отправлена', icon: '📄' },
  { id: 'won', label: 'Выиграна', icon: '🏆' },
  { id: 'lost', label: 'Проиграна', icon: '❌' },
];

export function statusInfo(id) {
  return LEAD_STATUS.find((s) => s.id === id) || LEAD_STATUS[0];
}

export function statusBadge(id) {
  const s = statusInfo(id);
  return (
    <span className={'badge badge-' + s.id}>
      {s.icon} {s.label}
    </span>
  );
}

export function newLead(data) {
  return {
    id: crypto.randomUUID(),
    title: data.title,
    client: data.client,
    phone: data.phone,
    object: data.object,
    comment: data.comment,
    status: 'new',
    createdAt: new Date().toISOString(),
  };
}