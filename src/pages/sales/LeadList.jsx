import Icon from '../../components/Icon.jsx';
import { statusInfo } from './leadStatus.jsx';
import { canEditLead, currentDept } from '../../data/leads.js';

function fmtDate(iso) {
  return new Date(iso).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const badgeClass = (status) =>
  status === 'done'
    ? 'stage-won'
    : status === 'lost'
      ? 'stage-lost'
      : 'stage-open';

export default function LeadList({
  leads,
  statuses,
  isDirector = false,
  currentUser,
  salesUsers = [],
  onStatusChange,
  onReassign,
  onEdit,
  onDelete,
  onOpenDocs,
  onSelect,
  selectedId,
}) {
  const rowClick = (e, lead) => {
    // клик по кнопкам/селектам внутри строки не выбирает заявку
    if (e.target.closest('button, select, a')) return;
    if (onSelect) onSelect(lead);
  };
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
          const dept = currentDept(lead);
          const editable = canEditLead(lead, currentUser);
          const showOwner =
            isDirector && currentUser && lead.ownerUsername !== currentUser.username;
          return (
            <tr
              key={lead.id}
              className={
                (onSelect ? 'row-clickable' : '') +
                (selectedId === lead.id ? ' row-selected' : '')
              }
              onClick={(e) => rowClick(e, lead)}
            >
              <td>
                <div className="td-strong">{lead.title}</div>
                {lead.object && <div className="td-small">{lead.object}</div>}
                {lead.comment && <div className="td-small">{lead.comment}</div>}
                {showOwner && (
                  <div className="td-small">
                    Продавец:{' '}
                    {onReassign && salesUsers.length > 0 ? (
                      <select
                        className="status-select"
                        value={lead.ownerUsername}
                        onChange={(e) => onReassign(lead.id, e.target.value)}
                        aria-label="Ответственный продавец"
                        title="Передать заявку другому продавцу"
                      >
                        {salesUsers.map((s) => (
                          <option key={s.username} value={s.username}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      lead.ownerName
                    )}
                  </div>
                )}
                {dept && (
                  <div className="td-small">
                    <span className="stage-badge stage-dept">
                      📨 В отделе: {dept.title}
                    </span>
                  </div>
                )}
              </td>
              <td className="td-muted">
                {lead.client}
                {lead.phone && <div className="td-small">{lead.phone}</div>}
              </td>
              <td>
                {editable ? (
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
                ) : (
                  <span className={'stage-badge ' + badgeClass(lead.status)}>
                    {statusInfo(lead.status).label}
                  </span>
                )}
              </td>
              <td className="td-muted">{fmtDate(lead.createdAt)}</td>
              <td className="td-actions">
                <button
                  className="btn-secondary"
                  title="Документы по заявке"
                  onClick={() => onOpenDocs && onOpenDocs(lead)}
                >
                  <Icon name="file" />
                  {lead.docCount > 0 ? `${lead.docCount} файл(ов)` : 'Нет файлов'}
                </button>
                {editable && (
                  <button
                    className="icon-btn"
                    title="Редактировать заявку"
                    onClick={() => onEdit(lead)}
                  >
                    <Icon name="edit" />
                  </button>
                )}
                {editable && (
                  <button
                    className="icon-btn danger"
                    title="Удалить заявку"
                    onClick={() => {
                      if (confirm('Удалить заявку?')) onDelete(lead.id);
                    }}
                  >
                    <Icon name="trash" />
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}