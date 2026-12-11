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

const TARGET_STATUS_LABEL = {
  legal: 'У юриста',
  accounting: 'У бухгалтера',
  construction: 'Строительство',
};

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
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">{dept.title} — заявки в работе</h1>
          <p className="subtitle">
            {dept.desc} Входящих: {entries.length}
          </p>
        </div>
      </div>

      <div className="table-card">
        <div className="table-head-bar">
          <span className="card-title">Очередь отдела</span>
          <span className="stage-badge stage-open">{entries.length} шт.</span>
        </div>

        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Заявка</th>
                <th>Контакт</th>
                <th>От менеджера</th>
                <th>Действия</th>
              </tr>
            </thead>
            <tbody>
              {entries.length === 0 && (
                <tr>
                  <td className="empty-cell" colSpan={4}>
                    Нет пересланных заявок. Когда менеджер переведёт заявку в
                    статус «{TARGET_STATUS_LABEL[deptId] || dept.title}», она
                    появится здесь автоматически.
                  </td>
                </tr>
              )}
              {entries.map((e) => (
                <tr key={e.leadId}>
                  <td>
                    <div className="td-strong">{e.title}</div>
                    {e.object && <div className="td-small">{e.object}</div>}
                    {e.comment && <div className="td-small">{e.comment}</div>}
                  </td>
                  <td className="td-muted">
                    {e.client}
                    {e.phone && <div className="td-small">{e.phone}</div>}
                  </td>
                  <td className="td-muted">
                    {e.ownerName}
                    <div className="td-small">{fmtDate(e.forwardedAt)}</div>
                  </td>
                  <td className="td-actions">
                    <button className="btn-secondary" onClick={() => returnToWork(e)}>
                      Вернуть в работу
                    </button>
                    <button className="btn-primary" onClick={() => markDone(e)}>
                      Готово
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}