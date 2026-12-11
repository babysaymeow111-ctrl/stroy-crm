import { useState } from 'react';
import { LEAD_STATUS } from './leadStatus.jsx';
import { useNavigate } from 'react-router-dom';

// Канбан-доска заявок (этап 2 роадмапа): перетаскивание карточек между этапами.
export default function KanbanBoard({ leads, onStatusChange, onSelect, selectedId }) {
  const [dragId, setDragId] = useState(null);
  const [overCol, setOverCol] = useState(null);
  const navigate = useNavigate();

  const onDrop = (statusId) => {
    setOverCol(null);
    const id = dragId;
    setDragId(null);
    if (!id) return;
    const lead = leads.find((l) => l.id === id);
    if (lead && lead.status !== statusId) onStatusChange(id, statusId);
  };

  return (
    <div className="kanban" role="group" aria-label="Канбан заявок">
      {LEAD_STATUS.map((s) => {
        const items = leads.filter((l) => l.status === s.id);
        return (
          <div
            key={s.id}
            className={
              'kanban-col' +
              (overCol === s.id ? ' drag-over' : '') +
              (dragId ? ' drag-target' : '')
            }
            onDragOver={(e) => {
              e.preventDefault();
              setOverCol(s.id);
            }}
            onDragLeave={() => setOverCol((c) => (c === s.id ? null : c))}
            onDrop={() => onDrop(s.id)}
          >
            <div className="kanban-col-head">
              <span className="kanban-col-icon">{s.icon}</span>
              <span className="kanban-col-title">{s.label}</span>
              <span className="kanban-col-count">{items.length}</span>
            </div>
            <div className="kanban-col-body">
              {items.length === 0 && <div className="kanban-empty">Пусто</div>}
              {items.map((l) => (
                <div
                  key={l.id}
                  draggable
                  onDragStart={(e) => {
                    setDragId(l.id);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', l.id);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setOverCol(null);
                  }}
                  onClick={() => onSelect(l)}
                  className={
                    'kanban-card' + (l.id === selectedId ? ' selected' : '')
                  }
                >
                  <div className="kanban-card-title">{l.title}</div>
                  <div className="kanban-card-meta">
                    {l.client}
                    {l.phone ? ` · ${l.phone}` : ''}
                  </div>
                  {l.ownerName && (
                    <div className="kanban-card-owner">→ {l.ownerName}</div>
                  )}
                  {l.deadline && (() => {
                    const today = new Date().toISOString().slice(0, 10);
                    const overdue =
                      l.deadline < today && !['done', 'lost'].includes(l.status);
                    const [, m, d] = l.deadline.split('-');
                    return (
                      <div
                        className={
                          'kanban-card-deadline' + (overdue ? ' overdue' : '')
                        }
                      >
                        {overdue ? '⚠ ' : '⏰ '}
                        {d}.{m}.{l.deadline.slice(0, 4)}
                      </div>
                    );
                  })()}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}