import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { api } from '../../api/client.js';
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
  bulkDelete,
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
  const [ownerFilter, setOwnerFilter] = useState('');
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
  const [importResult, setImportResult] = useState(null);
  const fileRef = useRef(null);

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
  // кому можно передать заявку: сотрудники с разрешением «Заявки»
  // доступ к продажам = модуль «Продажи» или право «Заявки»: такие сотрудники
  // могут владеть заявками — они в переносах и в фильтре «по менеджеру»
  const salesUsers = employees.filter(
    (e) =>
      (e.perms || []).includes('sales') ||
      (e.perms || []).includes('manage_leads')
  );
  const ownerCandidates = salesUsers;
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

  // на телефоне панель заявки встаёт под длинным списком — при выборе
  // прокручиваем к ней, иначе кажется, что «ничего не открывается»
  const panelRef = useRef(null);
  useEffect(() => {
    if (!selectedId) return;
    if (!window.matchMedia('(max-width: 960px)').matches) return;
    const t = setTimeout(() => {
      panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
    return () => clearTimeout(t);
  }, [selectedId]);

  // поиск: тема, клиент, телефон, объект, ответственный, комментарий
  const searched = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return leads;
    return leads.filter((l) =>
      [l.title, l.client, l.phone, l.object, l.ownerName, l.comment]
        .some((v) => (v || '').toLowerCase().includes(q))
    );
  }, [leads, search]);

  const visible = useMemo(() => {
    const byStatus =
      filter === 'all' ? searched : searched.filter((l) => l.status === filter);
    return ownerFilter
      ? byStatus.filter((l) => l.ownerUsername === ownerFilter)
      : byStatus;
  }, [searched, filter, ownerFilter]);

  const counts = useMemo(() => {
    const c = { all: leads.length };
    for (const s of LEAD_STATUS)
      c[s.id] = leads.filter((l) => l.status === s.id).length;
    return c;
  }, [leads]);

  const isDirector = canPerm(user, 'director');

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

  const applyBulkDelete = async () => {
    if (!selectedIds.size) return;
    const n = selectedIds.size;
    if (!confirm(`Удалить выбранные заявки (${n})? Заявки и их файлы будут удалены безвозвратно.`)) return;
    setBulkBusy(true);
    try {
      const r = await bulkDelete([...selectedIds]);
      setSelectedIds(new Set());
      await reload();
      const parts = [`Удалено заявок: ${r.deleted}`];
      if (r.skipped?.length) parts.push(`пропущено: ${r.skipped.length}`);
      alert(parts.join('. '));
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

  // ——— импорт заявок из Excel ———
  const IMPORT_COLS = [
    ['title', ['заявка', 'название', 'тема', 'title']],
    ['client', ['клиент', 'customer', 'заказчик', 'имя клиента']],
    ['phone', ['телефон', 'phone', 'тел', 'номер телефона']],
    ['object', ['объект', 'object', 'адрес']],
    ['owner', ['менеджер', 'ответственный', 'owner', 'продавец']],
    ['status', ['статус', 'status', 'этап']],
    ['deadline', ['срок', 'дедлайн', 'deadline', 'срок заявки']],
    ['createdAt', ['дата', 'дата создания', 'создана', 'дата заявки']],
    ['comment', ['комментарий', 'comment', 'примечание']],
  ];
  const normHeader = (s) => String(s || '').trim().toLowerCase().replace(/ё/g, 'е');

  const downloadImportTemplate = () =>
    exportExcel('шаблон-заявок.xlsx', [
      {
        name: 'Заявки',
        rows: [
          ['Заявка', 'Клиент', 'Телефон', 'Объект', 'Менеджер', 'Статус', 'Срок', 'Дата создания', 'Комментарий'],
          [
            'Дом из бруса 8x8',
            'Иванов Иван',
            '+7 900 000-00-00',
            'ул. Ленина 8',
            'Климентьева Вероника',
            'Новая',
            '2026-03-01',
            '2026-01-15',
            'пример строки — замените данными',
          ],
        ],
      },
    ]);

  // «15.05.26» / «15.05.2026» / «5/15/26» → «2026-05-15» для сервера
  const normalizeDate = (s) => {
    const t = String(s || '').trim();
    const m = t.match(/^(\d{1,2})[./](\d{1,2})[./](\d{2,4})$/);
    if (!m) return t;
    const y = m[3].length === 2 ? '20' + m[3] : m[3];
    const a = Number(m[1]);
    const b = Number(m[2]);
    // слэш — м/д/гг (месяц первым), точка — дд/мм/гг
    const slash = t.includes('/');
    const day = slash ? b : a;
    const mon = slash ? a : b;
    return `${y}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  };

  const importLeadsFile = async (file) => {
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      // лист «Импорт заявок» приоритетнее остальных
      const sheetName = wb.SheetNames.find((n) => /импорт/i.test(n)) || wb.SheetNames[0];
      const ws = wb.Sheets[sheetName];
      if (!ws) throw new Error('В файле нет листов');
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
      const cols = {};
      let headerIdx = -1;
      rows.forEach((row, i) => {
        if (headerIdx >= 0) return;
        row.forEach((cell, c) => {
          const n = normHeader(cell);
          for (const [key, names] of IMPORT_COLS) {
            if (cols[key] === undefined && names.includes(n)) cols[key] = c;
          }
        });
        if (cols.title !== undefined) headerIdx = i;
      });
      if (headerIdx < 0) {
        throw new Error(
          'Не найдена строка заголовков: в первой строке листа должно быть название колонки «Заявка» (или «Клиент», «Телефон»…)'
        );
      }
      const leads = [];
      for (let i = headerIdx + 1; i < rows.length; i++) {
        const row = rows[i];
        const get = (k) => (cols[k] === undefined ? '' : String(row[cols[k]] ?? '').trim());
        if (!get('title') && !get('client') && !get('phone')) continue;
        leads.push({
          title: get('title'),
          client: get('client'),
          phone: get('phone'),
          object: get('object'),
          owner: get('owner'),
          status: get('status'),
          deadline: get('deadline'),
          createdAt: normalizeDate(get('createdAt')),
          comment: get('comment'),
        });
      }
      if (!leads.length) throw new Error('В файле нет строк с заявками');
      const res = await api('/leads/import', { method: 'POST', body: { leads } });
      setImportResult(res);
      await reload();
    } catch (e) {
      alert(e.message);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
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
          <button
            className="btn-secondary"
            onClick={() => fileRef.current && fileRef.current.click()}
            title="Загрузить заявки из файла Excel"
          >
            Импорт
          </button>
          <button
            className="btn-secondary"
            onClick={downloadImportTemplate}
            title="Скачать шаблон Excel для импорта"
          >
            Шаблон
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files && e.target.files[0];
              if (f) importLeadsFile(f);
            }}
          />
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
            <select
              className="input"
              style={{ width: 210 }}
              value={ownerFilter}
              onChange={(e) => setOwnerFilter(e.target.value)}
              aria-label="Фильтр по менеджеру"
              title="Показать заявки, которые ведёт выбранный менеджер"
            >
              <option value="">Все менеджеры</option>
              {ownerCandidates.map((e) => (
                <option key={e.username} value={e.username}>
                  {e.name}
                </option>
              ))}
            </select>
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
                className="btn-primary danger"
                onClick={applyBulkDelete}
                disabled={bulkBusy}
              >
                {bulkBusy ? 'Удаляю…' : 'Удалить выбранные'}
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

        <div ref={panelRef}>
          <LeadPanel
            lead={selectedLead}
            canUpload={canUploadDocs(user)}
            currentUser={user}
            onDocsChanged={reload}
            onReassign={isDirector ? reassign : null}
            onClose={() => setSelectedId(null)}
          />
        </div>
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

      {importResult && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setImportResult(null);
          }}
        >
          <div className="modal">
            <h2 className="modal-title">
              <Icon name="file" /> Импорт заявок из Excel
            </h2>
            <p>
              Создано заявок: <b>{importResult.created}</b> из {importResult.total}.
            </p>
            {importResult.skipped.length > 0 && (
              <>
                <p className="settings-hint">Пропущены строки:</p>
                <ul className="import-skipped">
                  {importResult.skipped.map((s) => (
                    <li key={s.row}>
                      Строка {s.row}: {s.reason}
                      {s.title ? ` — «${s.title}»` : ''}
                    </li>
                  ))}
                </ul>
              </>
            )}
            <button className="btn-primary" onClick={() => setImportResult(null)}>
              Закрыть
            </button>
          </div>
        </div>
      )}
    </>
  );
}