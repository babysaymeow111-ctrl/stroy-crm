import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { LEAD_STATUS } from './leadStatus.jsx';
import {
  loadLeads,
  saveLeads,
  createLead,
  updateLead,
  leadsForSales,
} from '../../data/leads.js';
import Icon from '../../components/Icon.jsx';
import LeadForm from './LeadForm.jsx';
import LeadList from './LeadList.jsx';

export default function SalesModule() {
  const { user, company } = useAuth();
  const [allLeads, setAllLeads] = useState(() => loadLeads(company.id));
  const [filter, setFilter] = useState('all');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);

  // отделы меняют заявки в общем хранилище — перечитываем, пока открыт модуль
  useEffect(() => {
    const timer = setInterval(() => setAllLeads(loadLeads(company.id)), 4000);
    return () => clearInterval(timer);
  }, []);

  // продавец видит только свои заявки, директор — все
  const leads = useMemo(() => leadsForSales(allLeads, user), [allLeads, user]);

  const addLead = (data) => {
    const next = [createLead(data, user), ...allLeads];
    saveLeads(company.id, next);
    setAllLeads(next);
    setShowForm(false);
  };

  const saveEdit = (id, data) => {
    setAllLeads(
      updateLead(company.id, id, {
        title: data.title,
        client: data.client,
        phone: data.phone,
        object: data.object,
        comment: data.comment,
      })
    );
    setEditing(null);
  };

  const changeStatus = (id, status) => {
    setAllLeads(updateLead(company.id, id, { status }));
  };

  const removeLead = (id) => {
    const next = allLeads.filter((l) => l.id !== id);
    saveLeads(company.id, next);
    setAllLeads(next);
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
            onStatusChange={changeStatus}
            onEdit={setEditing}
            onDelete={removeLead}
          />
        </div>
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