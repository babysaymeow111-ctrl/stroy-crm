import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { LEAD_STATUS, statusInfo } from './leadStatus.jsx';
import { leadsForSales, canUploadDocs } from '../../data/leads.js';
import { canPerm } from '../../data/store.js';
import {
  fetchLeads,
  createLeadApi,
  patchLead,
  deleteLeadApi,
  bulkUpdate,
} from '../../api/leadsApi.js';
import Icon from '../../components/Icon.jsx';
import LeadForm from './LeadForm.jsx';
import LeadList from './LeadList.jsx';
import KanbanBoard from './KanbanBoard.jsx';
import LeadPanel from '../../components/LeadPanel.jsx';
import QuickLeadModal from './QuickLeadModal.jsx';
import { exportExcel } from '../../utils/exportExcel.js';

export default function SalesModule() {
  const { user, company, employees } = useAuth();
  const [allLeads, setAllLeads] = useState([]);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [view, setView] = useState('table');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [showQuick, setShowQuick] = useState(false);
  const [quickDraftData, setQuickDraftData] = useState(null);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [bulkStatus, setBulkStatus] = useState('work');
  const [bulkBusy, setBulkBusy] = useState(false);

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
  // кому можно передать заявку: sales-сотрудники, директор и все,
  // у кого есть доступ к модулю «sales» (свои роли)
  const salesUsers = employees.filter(
    (e) => e.role === 'sales' || e.role === 'director' || (e.perms || []).includes('sales')
  );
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

  // поиск: тема, клиент, телефон, объект, ответственный, комментарий
  const searched = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return leads;
    return leads.filter((l) =>
      [l.title, l.client, l.phone, l.object, l.ownerName, l.comment]
        .some((v) => (v || '').toLowerCase().includes(q))
    );
  }, [leads, search]);

  const visible = useMemo(
    () =>
      filter === 'all'
        ? searched
        : searched.filter((l) => l.status === filter),
    [searched, filter]
  );

  const counts = useMemo(() => {
    const c = { all: leads.length };
    for (const s of LEAD_STATUS)
      c[s.id] = leads.filter((l) => l.status === s.id).length;
    return c;
  }, [leads]);

  const isDirector = canPerm(user, 'manage_leads');

  // быстрый ввод: черновик из письма/звонка → форма с подтверждением
  const applyQuickDraft = (draft) => {
    setShowQuick(false);
    setQuickDraftData(draft);
  };

  // массовые операции: пакетная смена статуса выбранных заявок
  const toggleSelect = (id) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleSelectAll = (list) =>
    setSelectedIds((prev) => {
      const all = list.length > 0 && list.every((l) => prev.has(l.id));
      return all ? new Set() : new Set(list.map((l) => l.id));
    });

  const applyBulk = async () => {
    if (!selectedIds.size) return;
    setBulkBusy(true);
    try {
      const r = await bulkUpdate([...selectedIds], bulkStatus, true);
      setSelectedIds(new Set());
      await reload();
      if (r.updated === 0) alert('Ни одна заявка не изменена (возможно, уже в этом статусе)');
    } catch (e) {
      alert(e.message);
    } finally {
      setBulkBusy(false);
    }
  };

  // выгрузка заявок в Excel (.xlsx)
  const exportExcelLeads = () => {
    exportExcel(`заявки-${new Date().toISOString().slice(0, 10)}.xlsx`, [
      {
        name: 'Заявки',
        rows: [
          ['Тема', 'Клиент', 'Телефон', 'Объект', 'Статус', 'Ответственный', 'Срок', 'Создана'],
          ...visible.map((l) => [
            l.title, l.client, l.phone, l.object,
            statusInfo(l.status).label, l.ownerName, l.deadline || '',
            new Date(l.createdAt).toLocaleDateString('ru-RU'),
          ]),
        ],
      },
    ]);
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
          <button
            className="btn-secondary"
            onClick={() => setShowQuick(true)}
            title="Создать заявку из текста письма или пропущенного звонка"
          >
            <Icon name="settings" />
            Из письма/звонка
          </button>
          <button className="btn-secondary" onClick={exportExcelLeads} title="Выгрузить в Excel">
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
            <input
              className="search-input"
              type="search"
              placeholder="Поиск: тема, клиент, телефон, объект…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Поиск по заявкам"
            />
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

          {selectedIds.size > 0 && view === 'table' && (
            <div className="bulk-bar">
              <span>Выбрано: {selectedIds.size}</span>
              <select
                className="status-select"
                value={bulkStatus}
                onChange={(e) => setBulkStatus(e.target.value)}
                aria-label="Новый статус"
              >
                {LEAD_STATUS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
              <button
                className="btn-primary"
                onClick={applyBulk}
                disabled={bulkBusy}
              >
                {bulkBusy ? 'Применяю…' : 'Применить статус'}
              </button>
              <button
                className="btn-secondary"
                onClick={() => setSelectedIds(new Set())}
              >
                Снять выделение
              </button>
            </div>
          )}

          <div className={view === 'table' ? 'table-scroll' : 'kanban-scroll'}>
            {view === 'table' ? (
              <LeadList
                leads={visible}
                statuses={LEAD_STATUS}
                search={search}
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
                selectedIds={selectedIds}
                onToggleSelect={toggleSelect}
                onToggleAll={toggleSelectAll}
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

      {showQuick && (
        <QuickLeadModal
          onSubmit={applyQuickDraft}
          onCancel={() => setShowQuick(false)}
        />
      )}

      {showForm && (
        <LeadForm onSubmit={addLead} onCancel={() => setShowForm(false)} />
      )}

      {quickDraftData && !showForm && (
        <LeadForm
          initial={quickDraftData}
          newTitle="Новая заявка — проверьте распознанные данные"
          onSubmit={(data) => {
            setQuickDraftData(null);
            addLead(data);
          }}
          onCancel={() => setQuickDraftData(null)}
        />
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