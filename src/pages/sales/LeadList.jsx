import Icon from '../../components/Icon.jsx';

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
  return (
    <table>
      <thead>
        <tr>
          <th>Заявка</th>
          <th>Контакт</th>
          <th>Статус</th>
          <th>Создана</th>
          <th aria-label="Действия" />
        </tr>
      </thead>
      <tbody>
        {leads.length === 0 && (
          <tr>
            <td className="empty-cell" colSpan={5}>
              Заявок пока нет. Нажмите «Новая заявка», чтобы добавить первую.
            </td>
          </tr>
        )}
        {leads.map((lead) => {
          const fwd = forwardedTo[lead.id];
          return (
            <tr key={lead.id}>
              <td>
                <div className="td-strong">{lead.title}</div>
                {lead.object && <div className="td-small">{lead.object}</div>}
                {lead.comment && <div className="td-small">{lead.comment}</div>}
                {fwd && (
                  <div className="td-small">
                    <span className="stage-badge stage-dept">
                      📨 В отделе: {fwd.deptTitle}
                    </span>
                  </div>
                )}
              </td>
              <td className="td-muted">
                {lead.client}
                {lead.phone && <div className="td-small">{lead.phone}</div>}
              </td>
              <td>
                <select
                  className="status-select"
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
              </td>
              <td className="td-muted">{fmtDate(lead.createdAt)}</td>
              <td className="td-actions">
                <button
                  className="icon-btn danger"
                  title="Удалить заявку"
                  onClick={() => {
                    if (confirm('Удалить заявку?')) onDelete(lead.id);
                  }}
                >
                  <Icon name="trash" />
                </button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}