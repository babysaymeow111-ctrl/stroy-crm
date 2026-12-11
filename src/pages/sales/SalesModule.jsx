import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { LEAD_STATUS, statusInfo } from './leadStatus.jsx';
import { leadsForSales, canUploadDocs } from '../../data/leads.js';
import {
  fetchLeads,
  createLeadApi,
  patchLead,
  deleteLeadApi,
} from '../../api/leadsApi.js';
import Icon from '../../components/Icon.jsx';
import LeadForm from './LeadForm.jsx';
import LeadList from './LeadList.jsx';
import KanbanBoard from './KanbanBoard.jsx';
import LeadPanel from '../../components/LeadPanel.jsx';

export default function SalesModule() {
  const { user, company, employees } = useAuth();
  const [allLeads, setAllLeads] = useState([]);
  const [filter, setFilter] = useState('all');
  const [view, setView] = useState('table');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [selectedId, setSelectedId] = useState(null);

  // отделы меняют заявки на сервере — перечитываем, пока модуль открыт
  const reload = useCallback(() => {
    fetchLeads().then(setAllLeads).catch(() => {});
  }, []);

  useEffect(() => {
    reload();
    const timer = setInterval(reload, 4000);
    return () => clearInterval(timer);
  }, [reload]);

  // продавец видит только свои заявки, директор — все
  const leads = useMemo(() => leadsForSales(allLeads, user), [allLeads, user]);

  const addLead = async (data) => {
    try {
      await createLeadApi(data);
      setShowForm(false);
      await reload();
    } catch (e) {
      alert(e.message);
    }
  };

  const saveEdit = async (id, data) => {
    try {
      await patchLead(id, {
        title: data.title,
        client: data.client,
        phone: data.phone,
        object: data.object,
        comment: data.comment,
        deadline: data.deadline || '',
      });
      setEditing(null);
      await reload();
    } catch (e) {
      alert(e.message);
    }
  };

  const changeStatus = async (id, status) => {
    try {
      await patchLead(id, { status });
      await reload();
    } catch (e) {
      alert(e.message);
    }
  };

  const removeLead = async (id) => {
    try {
      await deleteLeadApi(id);
      await reload();
    } catch (e) {
      alert(e.message);
    }
  };

  // директор передаёт заявку другому продавцу
  const salesUsers = employees.filter((e) => e.role === 'sales');
  const reassign = async (leadId, ownerUsername) => {
    try {
      await patchLead(leadId, { owner: ownerUsername });
      await reload();
    } catch (e) {
      alert(e.message);
    }
  };

  // выбранный заявка открывается в правой панели (подробности, документы, история)
  const selectedLead = useMemo(
    () => allLeads.find((l) => l.id === selectedId) || null,
    [allLeads, selectedId]
  );

  const selectLead = (lead) => setSelectedId(lead.id);

  const visible = useMemo(
    () => (filter === 'all' ? leads : leads.filter((l) => l.status === filter)),
    [leads, filter]
  );

  const counts = useMemo(() => {
    const c = { all: leads.length };
    for (const s of LEAD_STATUS)
      c[s.id] = leads.filter((l) => l.status === s.id).length;
    return c;
  }, [leads]);

  const isDirector = user.role === 'director';

  // выгрузка заявок в CSV (открывается в Excel)
  const exportCsv = () => {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['Тема', 'Клиент', 'Телефон', 'Объект', 'Статус', 'Ответственный', 'Срок', 'Создана'];
    const rows = visible.map((l) => [
      l.title, l.client, l.phone, l.object,
      statusInfo(l.status).label, l.ownerName, l.deadline || '',
      new Date(l.createdAt).toLocaleDateString('ru-RU'),
    ]);
    const csv = '\uFEFF' + [head, ...rows].map((r) => r.map(esc).join(';')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `заявки-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Продажи — заявки</h1>
          <p className="subtitle">
            {isDirector
              ? 'Директор видит заявки всех менеджеров'
              : `${user.name} · видны только ваши заявки и их статусы`}
          </p>
        </div>
        <div className="page-header-actions">
          <button className="btn-secondary" onClick={exportCsv} title="Выгрузить в Excel (CSV)">
            <Icon name="file" />
            Экспорт
          </button>
          <button className="btn-primary" onClick={() => setShowForm(true)}>
            <Icon name="plus" />
            Новая заявка
          </button>
        </div>
      </div>

      <div className={'split-layout' + (view === 'kanban' ? ' kanban-mode' : '')}>
        <div className="table-card">
          <div className="table-head-bar">
            <div className="view-toggle" role="group" aria-label="Вид заявок">
              <button
                className={'view-btn' + (view === 'table' ? ' active' : '')}
                onClick={() => setView('table')}
              >
                Таблица
              </button>
              <button
                className={'view-btn' + (view === 'kanban' ? ' active' : '')}
                onClick={() => setView('kanban')}
              >
                Канбан
              </button>
            </div>
            {view === 'table' ? (
              <div className="filter-pills" role="group" aria-label="Фильтр по статусу">
                <button
                  className={'filter-pill' + (filter === 'all' ? ' active' : '')}
                  onClick={() => setFilter('all')}
                >
                  Все ({counts.all})
                </button>
                {LEAD_STATUS.map((s) => (
                  <button
                    key={s.id}
                    className={'filter-pill' + (filter === s.id ? ' active' : '')}
                    onClick={() => setFilter(s.id)}
                  >
                    {s.label} ({counts[s.id] || 0})
                  </button>
                ))}
              </div>
            ) : (
              <span className="card-title">
                Перетащите заявку между этапами
              </span>
            )}
          </div>

          <div className={view === 'table' ? 'table-scroll' : 'kanban-scroll'}>
            {view === 'table' ? (
              <LeadList
                leads={visible}
                statuses={LEAD_STATUS}
                isDirector={isDirector}
                currentUser={user}
                salesUsers={salesUsers}
                onStatusChange={changeStatus}
                onReassign={isDirector ? reassign : null}
                onEdit={setEditing}
                onDelete={removeLead}
                onOpenDocs={selectLead}
                onSelect={selectLead}
                selectedId={selectedId}
              />
            ) : (
              <KanbanBoard
                leads={visible}
                onStatusChange={changeStatus}
                onSelect={selectLead}
                selectedId={selectedId}
              />
            )}
          </div>
        </div>

        <LeadPanel
          lead={selectedLead}
          canUpload={canUploadDocs(user)}
          currentUser={user}
          onDocsChanged={reload}
          onClose={() => setSelectedId(null)}
        />
      </div>

      {showForm && (
        <LeadForm onSubmit={addLead} onCancel={() => setShowForm(false)} />
      )}

      {editing && (
        <LeadForm
          initial={editing}
          onSubmit={(data) => saveEdit(editing.id, data)}
          onCancel={() => setEditing(null)}
        />
      )}
    </>
  );
}