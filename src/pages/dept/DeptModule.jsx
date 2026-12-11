import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { DEPARTMENTS } from '../../data/handoff.js';
import { leadsForDept, canUploadDocs } from '../../data/leads.js';
import { fetchLeads, patchLead } from '../../api/leadsApi.js';
import Icon from '../../components/Icon.jsx';
import LeadPanel from '../../components/LeadPanel.jsx';
import { deadlineInfo } from '../sales/LeadList.jsx';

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
  const { user, company } = useAuth();
  const dept = DEPARTMENTS[deptId];
  const [leads, setLeads] = useState([]);
  const [selectedId, setSelectedId] = useState(null);

  const reload = useCallback(() => {
    fetchLeads()
      .then((all) => setLeads(leadsForDept(all, deptId)))
      .catch(() => {});
  }, [deptId]);

  useEffect(() => {
    reload();
    setSelectedId(null);
    // менеджер может менять статусы — перечитываем очередь
    const timer = setInterval(reload, 4000);
    return () => clearInterval(timer);
  }, [deptId, company.id, reload]);

  if (!dept) return null;

  const returnToWork = async (lead) => {
    try {
      await patchLead(lead.id, { status: 'work' });
      await reload();
    } catch (e) {
      alert(e.message);
    }
  };
  const markDone = async (lead) => {
    try {
      await patchLead(lead.id, { status: 'done' });
      await reload();
    } catch (e) {
      alert(e.message);
    }
  };

  // подробности выбранной заявки — в правой панели (вместо модального окна)
  const selectedLead = useMemo(
    () => leads.find((l) => l.id === selectedId) || null,
    [leads, selectedId]
  );

  const canDocs = canUploadDocs(user);

  const rowClick = (e, lead) => {
    if (e.target.closest('button, select, a')) return;
    setSelectedId(lead.id);
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">{dept.title} — заявки в работе</h1>
          <p className="subtitle">
            {dept.desc} Входящих: {leads.length}
          </p>
        </div>
      </div>

      <div className="split-layout">
        <div className="table-card">
          <div className="table-head-bar">
            <span className="card-title">Очередь отдела</span>
            <span className="stage-badge stage-open">{leads.length} шт.</span>
          </div>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Заявка</th>
                  <th>Контакт</th>
                  <th>От менеджера</th>
                  <th>Документы</th>
                  <th>Действия</th>
                </tr>
              </thead>
              <tbody>
                {leads.length === 0 && (
                  <tr>
                    <td className="empty-cell" colSpan={5}>
                      Нет пересланных заявок. Когда менеджер переведёт заявку в
                      статус «{TARGET_STATUS_LABEL[deptId] || dept.title}», она
                      появится здесь автоматически.
                    </td>
                  </tr>
                )}
                {leads.map((lead) => (
                  <tr
                    key={lead.id}
                    className={
                      'row-clickable' +
                      (selectedId === lead.id ? ' row-selected' : '') +
                      (deadlineInfo(lead)?.overdue ? ' row-overdue' : '')
                    }
                    onClick={(e) => rowClick(e, lead)}
                  >
                    <td>
                      <div className="td-strong">{lead.title}</div>
                      {deadlineInfo(lead) && (
                        <div
                          className={
                            'td-small' +
                            (deadlineInfo(lead).overdue ? ' td-overdue' : '')
                          }
                        >
                          {deadlineInfo(lead).overdue
                            ? '⚠ Просрочен срок: '
                            : '⏰ Срок: '}
                          {deadlineInfo(lead).label}
                        </div>
                      )}
                      {lead.object && <div className="td-small">{lead.object}</div>}
                      {lead.comment && <div className="td-small">{lead.comment}</div>}
                    </td>
                    <td className="td-muted">
                      {lead.client}
                      {lead.phone && <div className="td-small">{lead.phone}</div>}
                    </td>
                    <td className="td-muted">
                      {lead.ownerName}
                      <div className="td-small">{fmtDate(lead.updatedAt || lead.createdAt)}</div>
                    </td>
                    <td>
                      <button
                        className="btn-secondary"
                        onClick={() => setSelectedId(lead.id)}
                      >
                        <Icon name="file" />
                        {lead.docCount > 0
                          ? `${lead.docCount} файл(ов)`
                          : 'Нет файлов'}
                      </button>
                    </td>
                    <td className="td-actions">
                      <button
                        className="btn-secondary"
                        onClick={() => returnToWork(lead)}
                      >
                        Вернуть в работу
                      </button>
                      <button className="btn-primary" onClick={() => markDone(lead)}>
                        Готово
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <LeadPanel
          lead={selectedLead}
          canUpload={canDocs}
          currentUser={user}
          onDocsChanged={reload}
          onClose={() => setSelectedId(null)}
        />
      </div>
    </>
  );
}