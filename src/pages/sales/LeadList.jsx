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

// срок (SLA): просрочка подсвечивается красным, пока заявка не закрыта
export function deadlineInfo(lead) {
  if (!lead.deadline) return null;
  const today = new Date().toISOString().slice(0, 10);
  const overdue = lead.deadline < today && !['done', 'lost'].includes(lead.status);
  const [, m, d] = lead.deadline.split('-');
  const label = `${d}.${m}.${lead.deadline.slice(0, 4)}`;
  return { label, overdue };
}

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
  search,
  selectedIds,
  onToggleSelect,
  onToggleAll,
}) {
  const rowClick = (e, lead) => {
    // клик по кнопкам/селектам внутри строки не выбирает заявку
    if (e.target.closest('button, select, a, input')) return;
    if (onSelect) onSelect(lead);
  };
  return (
    <table>
      <thead>
        <tr>
          {onToggleAll && (
            <th className="th-check">
              <input
                type="checkbox"
                aria-label="Выбрать все заявки"
                checked={
                  leads.length > 0 &&
                  leads.every((l) => selectedIds?.has(l.id))
                }
                onChange={() => onToggleAll(leads)}
              />
            </th>
          )}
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
            <td className="empty-cell" colSpan={onToggleAll ? 6 : 5}>
              {search && search.trim()
                ? `По запросу «${search.trim()}» ничего не найдено.`
                : 'Заявок пока нет. Нажмите «Новая заявка», чтобы добавить первую.'}
            </td>
          </tr>
        )}
        {leads.map((lead) => {
          const dept = currentDept(lead);
          const editable = canEditLead(lead, currentUser);
          const dl = deadlineInfo(lead);
          // директор переназначает любую заявку, в том числе свою
          const showOwner = isDirector && !!currentUser;
          return (
            <tr
              key={lead.id}
              className={
                (onSelect ? 'row-clickable' : '') +
                (selectedId === lead.id ? ' row-selected' : '') +
                (dl && dl.overdue ? ' row-overdue' : '')
              }
              onClick={(e) => rowClick(e, lead)}
            >
              {onToggleAll && (
                <td className="td-check">
                  <input
                    type="checkbox"
                    aria-label={`Выбрать заявку «${lead.title}»`}
                    checked={selectedIds?.has(lead.id) || false}
                    onChange={() => onToggleSelect(lead.id)}
                  />
                </td>
              )}
              <td>
                <div className="td-strong">{lead.title}</div>
                {dl && (
                  <div className={'td-small' + (dl.overdue ? ' td-overdue' : '')}>
                    {dl.overdue ? '⚠ Просрочен срок: ' : '⏰ Срок: '}
                    {dl.label}
                  </div>
                )}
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