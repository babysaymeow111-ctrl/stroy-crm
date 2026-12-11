import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { LEAD_STATUS, newLead, migrateStatus } from './leadStatus.jsx';
import LeadForm from './LeadForm.jsx';
import LeadList from './LeadList.jsx';

const storageKey = (username) => `stroycrm:sales:${username}`;

function loadLeads(key) {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || '[]');
    return raw.map((l) => ({ ...l, status: migrateStatus(l.status) }));
  } catch {
    return [];
  }
}

export default function SalesModule() {
  const { user } = useAuth();
  const key = storageKey(user.username);

  const [leads, setLeads] = useState(() => loadLeads(key));
  const [filter, setFilter] = useState('all');
  const [showForm, setShowForm] = useState(false);

  // при смене пользователя (входе) перечитываем его заявки
  useEffect(() => {
    setLeads(loadLeads(key));
    setFilter('all');
    setShowForm(false);
  }, [key]);

  const persist = (next) => {
    setLeads(next);
    localStorage.setItem(key, JSON.stringify(next));
  };

  const addLead = (data) => {
    persist([newLead(data), ...leads]);
    setShowForm(false);
  };

  const changeStatus = (id, status) => {
    persist(leads.map((l) => (l.id === id ? { ...l, status } : l)));
  };

  const removeLead = (id) => {
    persist(leads.filter((l) => l.id !== id));
  };

  const visible = useMemo(
    () => (filter === 'all' ? leads : leads.filter((l) => l.status === filter)),
    [leads, filter]
  );

  const counts = useMemo(() => {
    const c = { all: leads.length };
    for (const s of LEAD_STATUS) c[s.id] = leads.filter((l) => l.status === s.id).length;
    return c;
  }, [leads]);

  return (
    <div className="page">
      <div className="module-header">
        <span className="module-icon">🤝</span>
        <div>
          <h1>Продажи — заявки</h1>
          <p className="subtitle">
            {user.name} · ваши заявки видят только вы
          </p>
        </div>
      </div>

      <div className="toolbar">
        <div className="filters">
          <button
            className={'filter-btn' + (filter === 'all' ? ' filter-active' : '')}
            onClick={() => setFilter('all')}
          >
            Все ({counts.all})
          </button>
          {LEAD_STATUS.map((s) => (
            <button
              key={s.id}
              className={'filter-btn' + (filter === s.id ? ' filter-active' : '')}
              onClick={() => setFilter(s.id)}
            >
              {s.icon} {s.label} ({counts[s.id] || 0})
            </button>
          ))}
        </div>
        <button className="btn btn-primary" onClick={() => setShowForm((v) => !v)}>
          {showForm ? 'Скрыть форму' : '+ Новая заявка'}
        </button>
      </div>

      {showForm && (
        <LeadForm
          onSubmit={addLead}
          onCancel={() => setShowForm(false)}
        />
      )}

      <LeadList
        leads={visible}
        statuses={LEAD_STATUS}
        onStatusChange={changeStatus}
        onDelete={removeLead}
      />
    </div>
  );
}