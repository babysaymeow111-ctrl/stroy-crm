import { useEffect, useState } from 'react';
import {
  DEPARTMENTS,
  deptKey,
  readJson,
  removeFromDepts,
  setOwnerLeadStatus,
} from '../../data/handoff.js';

function fmtDate(iso) {
  return new Date(iso).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function DeptModule({ deptId }) {
  const dept = DEPARTMENTS[deptId];
  const [entries, setEntries] = useState(() => readJson(deptKey(deptId), []));

  useEffect(() => {
    setEntries(readJson(deptKey(deptId), []));
  }, [deptId]);

  if (!dept) return null;

  const reload = () => setEntries(readJson(deptKey(deptId), []));

  const returnToWork = (e) => {
    setOwnerLeadStatus(e.ownerUsername, e.leadId, 'work');
    removeFromDepts(e.leadId);
    reload();
  };

  const markDone = (e) => {
    setOwnerLeadStatus(e.ownerUsername, e.leadId, 'done');
    removeFromDepts(e.leadId);
    reload();
  };

  return (
    <div className="page">
      <div className="module-header">
        <span className="module-icon">{dept.icon}</span>
        <div>
          <h1>{dept.title} — заявки в работе</h1>
          <p className="subtitle">
            {dept.desc} Входящих: {entries.length}
          </p>
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="placeholder">
          Нет пересланных заявок. Когда менеджер переведёт заявку в статус
          «{dept.title === 'Юристы' ? 'У юриста' : dept.title === 'Бухгалтерия' ? 'У бухгалтера' : 'Строительство'}»,
          она появится здесь автоматически.
        </div>
      ) : (
        <div className="lead-list">
          {entries.map((e) => (
            <div key={e.leadId} className="lead-card">
              <div className="lead-main">
                <div className="lead-title">{e.title}</div>
                <div className="lead-meta">
                  👤 {e.client}
                  {e.phone && <> · 📞 {e.phone}</>}
                  {e.object && <> · 📍 {e.object}</>}
                </div>
                {e.comment && <div className="lead-comment">{e.comment}</div>}
                <div className="lead-date">
                  От менеджера: {e.ownerName} · переслано: {fmtDate(e.forwardedAt)}
                </div>
              </div>
              <div className="lead-actions">
                <button className="btn" onClick={() => returnToWork(e)}>
                  ↩️ Вернуть в работу
                </button>
                <button
                  className="btn btn-primary"
                  onClick={() => markDone(e)}
                >
                  ✅ Готово
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}