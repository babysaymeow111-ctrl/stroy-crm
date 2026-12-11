import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { LEAD_STATUS, newLead, migrateStatus } from './leadStatus.jsx';
import {
  DEPARTMENTS,
  STATUS_DEPT,
  deptKey,
  forwardToDept,
  readJson,
  removeFromDepts,
  syncHandoff,
} from '../../data/handoff.js';
import Icon from '../../components/Icon.jsx';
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
  // и доотправляем в отделы заявки, которые уже «у отделов»
  useEffect(() => {
    const loaded = loadLeads(key);
    loaded.forEach((l) => {
      const deptId = STATUS_DEPT[l.status];
      if (deptId) forwardToDept(l, user, deptId);
    });
    setLeads(loaded);
    setFilter('all');
    setShowForm(false);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const persist = (next) => {
    setLeads(next);
    localStorage.setItem(key, JSON.stringify(next));
  };

  const addLead = (data) => {
    persist([newLead(data), ...leads]);
    setShowForm(false);
  };

  const changeStatus = (id, status) => {
    const next = leads.map((l) => (l.id === id ? { ...l, status } : l));
    persist(next);
    // статус-отдел ⇒ переслать заявку в отдел, иначе — забрать обратно
    const updated = next.find((l) => l.id === id);
    syncHandoff(updated, user);
  };

  const removeLead = (id) => {
    persist(leads.filter((l) => l.id !== id));
    removeFromDepts(id);
  };

  // менеджер отслеживает решения отделов: перечитываем заявки,
  // пока открыт модуль (отделы меняют статус в том же хранилище)
  useEffect(() => {
    const timer = setInterval(() => setLeads(loadLeads(key)), 4000);
    return () => clearInterval(timer);
  }, [key]);

  // где сейчас находится каждая заявка (в каком отделе)
  const forwardedTo = useMemo(() => {
    const map = {};
    for (const deptId of Object.keys(DEPARTMENTS)) {
      for (const e of readJson(deptKey(deptId), [])) {
        map[e.leadId] = {
          deptTitle: DEPARTMENTS[deptId].title,
          forwardedAt: e.forwardedAt,
        };
      }
    }
    return map;
  }, [leads]);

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
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Продажи — заявки</h1>
          <p className="subtitle">
            {user.name} · ваши заявки видят только вы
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
          <span className="card-title">Мои заявки</span>
        </div>

        <div className="table-scroll">
          <LeadList
            leads={visible}
            statuses={LEAD_STATUS}
            forwardedTo={forwardedTo}
            onStatusChange={changeStatus}
            onDelete={removeLead}
          />
        </div>
      </div>

      {showForm && (
        <LeadForm
          onSubmit={addLead}
          onCancel={() => setShowForm(false)}
        />
      )}
    </>
  );
}