import { statusBadge } from './leadStatus.jsx';

function fmtDate(iso) {
  return new Date(iso).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function LeadList({
  leads,
  statuses,
  forwardedTo = {},
  onStatusChange,
  onDelete,
}) {
  if (leads.length === 0) {
    return (
      <div className="placeholder">
        Заявок пока нет. Нажмите «+ Новая заявка», чтобы добавить первую.
      </div>
    );
  }

  return (
    <div className="lead-list">
      {leads.map((lead) => (
        <div key={lead.id} className="lead-card">
          <div className="lead-main">
            <div className="lead-title">{lead.title}</div>
            <div className="lead-meta">
              👤 {lead.client}
              {lead.phone && <> · 📞 {lead.phone}</>}
              {lead.object && <> · 📍 {lead.object}</>}
            </div>
            {lead.comment && <div className="lead-comment">{lead.comment}</div>}
            <div className="lead-date">Создана: {fmtDate(lead.createdAt)}</div>
            {forwardedTo[lead.id] && (
              <div className="lead-forwarded">
                📨 Сейчас в отделе: {forwardedTo[lead.id].deptTitle} · переслано{' '}
                {fmtDate(forwardedTo[lead.id].forwardedAt)}
              </div>
            )}
          </div>
          <div className="lead-actions">
            <select
              value={lead.status}
              onChange={(e) => onStatusChange(lead.id, e.target.value)}
              aria-label="Статус заявки"
            >
              {statuses.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            <button
              className="btn btn-danger"
              onClick={() => {
                if (confirm('Удалить заявку?')) onDelete(lead.id);
              }}
            >
              Удалить
            </button>
          </div>
          <div className="lead-badge">{statusBadge(lead.status)}</div>
        </div>
      ))}
    </div>
  );
}