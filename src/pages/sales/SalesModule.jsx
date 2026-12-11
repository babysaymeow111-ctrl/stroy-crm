import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { LEAD_STATUS } from './leadStatus.jsx';
import { leadsForSales, formatSize } from '../../data/leads.js';
import {
  fetchLeads,
  createLeadApi,
  patchLead,
  deleteLeadApi,
  fetchDocs,
} from '../../api/leadsApi.js';
import { docFileUrl } from '../../api/client.js';
import Icon from '../../components/Icon.jsx';
import LeadForm from './LeadForm.jsx';
import LeadList from './LeadList.jsx';

function fmtDate(iso) {
  return new Date(iso).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function SalesModule() {
  const { user, company, employees } = useAuth();
  const [allLeads, setAllLeads] = useState([]);
  const [filter, setFilter] = useState('all');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [docsLead, setDocsLead] = useState(null);
  const [docs, setDocs] = useState([]);
  const [docsError, setDocsError] = useState('');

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

  // документы по заявке: продавец видит, что прикрепил отдел (договор, счёт…)
  const openDocs = (lead) => {
    setDocsError('');
    setDocs([]);
    setDocsLead(lead);
    fetchDocs(lead.id).then(setDocs).catch((e) => setDocsError(e.message));
  };

  const downloadDoc = async (doc) => {
    try {
      const url = await docFileUrl(doc.id);
      const a = document.createElement('a');
      a.href = url;
      a.download = doc.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      setDocsError(e.message);
    }
  };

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
        <button className="btn-primary" onClick={() => setShowForm(true)}>
          <Icon name="plus" />
          Новая заявка
        </button>
      </div>

      <div className="table-card">
        <div className="table-head-bar">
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
          <span className="card-title">
            {isDirector ? 'Все заявки' : 'Мои заявки'}
          </span>
        </div>

        <div className="table-scroll">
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
            onOpenDocs={openDocs}
          />
        </div>
      </div>

      {docsLead && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDocsLead(null);
          }}
        >
          <div className="modal">
            <h2 className="modal-title">Документы: {docsLead.title}</h2>
            <p className="doc-subtitle">
              {docsLead.client} · {docsLead.object || 'без адреса'}
            </p>
            <p className="doc-hint">
              Файлы прикрепляют юристы и бухгалтеры. Здесь можно их посмотреть
              и скачать.
            </p>

            {docsError && <div className="login-error">{docsError}</div>}

            <div className="doc-list">
              {docs.length === 0 && (
                <div className="doc-empty">Отдел ещё не прикрепил файлы.</div>
              )}
              {docs.map((doc) => (
                <div className="doc-row" key={doc.id}>
                  <div className="doc-info">
                    <div className="doc-name">{doc.name}</div>
                    <div className="doc-meta">
                      {formatSize(doc.size)} · {doc.uploadedBy},{' '}
                      {fmtDate(doc.createdAt)}
                    </div>
                  </div>
                  <div className="doc-actions">
                    <button
                      className="icon-btn"
                      title="Скачать"
                      onClick={() => downloadDoc(doc)}
                    >
                      <Icon name="download" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setDocsLead(null)}
              >
                Закрыть
              </button>
            </div>
          </div>
        </div>
      )}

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