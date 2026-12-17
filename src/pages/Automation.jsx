import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { canPerm } from '../data/store.js';
import Icon from '../components/Icon.jsx';

const EVENT_LABELS = {
  'lead.created': 'Создана новая заявка',
  'lead.status_changed': 'Изменился статус заявки',
  'lead.stale': 'Заявка замолчала (нет движения)',
};

const STATUS_LABELS = {
  new: 'Новая', work: 'В работе', legal: 'У юриста', quote: 'Смета отправлена',
  contract: 'Договор отправлен', accounting: 'У бухгалтера',
  construction: 'Строительство', done: 'Готово', lost: 'Проиграна',
};

const ACTION_LABELS = { notify: 'Уведомить', assign: 'Назначить', set_status: 'Перевести в статус' };

function ruleText(r) {
  const cond = r.toStatus ? ` → статус «${STATUS_LABELS[r.toStatus] || r.toStatus}»` : '';
  const act =
    r.actionType === 'notify'
      ? r.actionValue === 'director'
        ? 'директору'
        : r.actionValue && r.actionValue !== 'owner'
          ? r.actionValue
          : 'владельцу заявки'
      : r.actionType === 'assign'
        ? r.actionValue === 'least_loaded'
          ? 'наименее загруженному продавцу'
          : r.actionValue && r.actionValue !== 'round_robin'
            ? r.actionValue
            : 'по очереди всем продавцам'
        : STATUS_LABELS[r.actionValue] || r.actionValue || '—';
  return `${EVENT_LABELS[r.event] || r.event}${cond} → ${ACTION_LABELS[r.actionType] || r.actionType} ${act}`;
}

function fmtTime(iso) {
  return new Date(iso).toLocaleString('ru-RU', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

export default function Automation() {
  const { user } = useAuth();
  const isDirector = canPerm(user, 'automation');
  const [rules, setRules] = useState([]);
  const [log, setLog] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // форма нового правила
  const [form, setForm] = useState({
    name: '', event: 'lead.created', fromStatus: '', toStatus: '',
    actionType: 'notify', actionValue: 'director',
  });

  const reload = useCallback(async () => {
    try {
      const [r, l] = await Promise.all([
        api('/automation/rules'),
        api('/automation/log'),
      ]);
      setRules(r);
      setLog(l);
      setError('');
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const run = async (fn) => {
    setBusy(true);
    try {
      await fn();
      await reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const addRule = (e) => {
    e.preventDefault();
    run(() =>
      api('/automation/rules', {
        method: 'POST',
        body: {
          name: form.name.trim() || `${EVENT_LABELS[form.event]} — ${ACTION_LABELS[form.actionType]}`,
          event: form.event,
          fromStatus: form.event === 'lead.status_changed' ? form.fromStatus : '',
          toStatus: form.event === 'lead.status_changed' ? form.toStatus : '',
          actionType: form.actionType,
          actionValue: form.actionValue,
        },
      })
    ).then(() => setForm((f) => ({ ...f, name: '' })));
  };

  const installPresets = () =>
    run(() =>
      api('/automation/presets', {
        method: 'POST',
        body: { presets: ['new_notify_director', 'done_notify_owner', 'stale_reassign'] },
      })
    );

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Автоматизация</h1>
          <p className="subtitle">
            Правила «когда → делать»: CRM сама уведомляет, переназначает и двигает заявки
          </p>
        </div>
        {isDirector && (
          <div className="page-header-actions">
            <button
              className="btn-secondary"
              disabled={busy}
              onClick={installPresets}
              title="Добавить готовые правила одним нажатием"
            >
              <Icon name="settings" />
              Готовые наборы
            </button>
          </div>
        )}
      </div>

      {error && <div className="login-error" style={{ marginBottom: 12 }}>{error}</div>}

      {isDirector && (
        <div className="table-card" style={{ marginBottom: 20 }}>
          <div className="table-head-bar">
            <span className="card-title">Новое правило</span>
          </div>
          <form className="settings-block rule-form" onSubmit={addRule}>
            <div className="field">
              <label>Название (необязательно)</label>
              <input
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Например: срочная заявка → директору"
              />
            </div>
            <div className="field">
              <label>Когда</label>
              <select
                value={form.event}
                onChange={(e) => setForm((f) => ({ ...f, event: e.target.value }))}
              >
                {Object.entries(EVENT_LABELS).map(([id, label]) => (
                  <option key={id} value={id}>{label}</option>
                ))}
              </select>
            </div>
            {form.event === 'lead.status_changed' && (
              <>
                <div className="field">
                  <label>Статус был</label>
                  <select
                    value={form.fromStatus}
                    onChange={(e) => setForm((f) => ({ ...f, fromStatus: e.target.value }))}
                  >
                    <option value="">любой</option>
                    {Object.entries(STATUS_LABELS).map(([id, label]) => (
                      <option key={id} value={id}>{label}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Стал</label>
                  <select
                    value={form.toStatus}
                    onChange={(e) => setForm((f) => ({ ...f, toStatus: e.target.value }))}
                  >
                    <option value="">любой</option>
                    {Object.entries(STATUS_LABELS).map(([id, label]) => (
                      <option key={id} value={id}>{label}</option>
                    ))}
                  </select>
                </div>
              </>
            )}
            <div className="field">
              <label>Делать</label>
              <select
                value={form.actionType}
                onChange={(e) => setForm((f) => ({ ...f, actionType: e.target.value }))}
              >
                {Object.entries(ACTION_LABELS).map(([id, label]) => (
                  <option key={id} value={id}>{label}</option>
                ))}
              </select>
            </div>
            {form.actionType === 'notify' && (
              <div className="field">
                <label>Кому</label>
                <select
                  value={form.actionValue}
                  onChange={(e) => setForm((f) => ({ ...f, actionValue: e.target.value }))}
                >
                  <option value="owner">Владельцу заявки</option>
                  <option value="director">Директору</option>
                </select>
              </div>
            )}
            {form.actionType === 'assign' && (
              <div className="field">
                <label>Кому</label>
                <select
                  value={form.actionValue}
                  onChange={(e) => setForm((f) => ({ ...f, actionValue: e.target.value }))}
                >
                  <option value="round_robin">По очереди всем продавцам</option>
                  <option value="least_loaded">Наименее загруженному продавцу</option>
                </select>
              </div>
            )}
            {form.actionType === 'set_status' && (
              <div className="field">
                <label>В статус</label>
                <select
                  value={form.actionValue}
                  onChange={(e) => setForm((f) => ({ ...f, actionValue: e.target.value }))}
                >
                  {Object.entries(STATUS_LABELS).map(([id, label]) => (
                    <option key={id} value={id}>{label}</option>
                  ))}
                </select>
              </div>
            )}
            <button className="btn-primary" type="submit" disabled={busy}>
              <Icon name="plus" />
              Добавить правило
            </button>
          </form>
        </div>
      )}

      <div className="table-card" style={{ marginBottom: 20 }}>
        <div className="table-head-bar">
          <span className="card-title">Правила ({rules.length})</span>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Правило</th>
                <th aria-label="Вкл/выкл" />
                {isDirector && <th aria-label="Удалить" />}
              </tr>
            </thead>
            <tbody>
              {rules.length === 0 && (
                <tr>
                  <td className="empty-cell" colSpan={isDirector ? 3 : 2}>
                    Правил пока нет. Добавьте своё или установите готовые наборы.
                  </td>
                </tr>
              )}
              {rules.map((r) => (
                <tr key={r.id}>
                  <td>
                    <div className="td-strong">{r.name}</div>
                    <div className="td-small">{ruleText(r)}</div>
                  </td>
                  <td className="td-actions">
                    <label className="switch" title={r.enabled ? 'Включено' : 'Выключено'}>
                      <input
                        type="checkbox"
                        checked={r.enabled}
                        disabled={!isDirector || busy}
                        onChange={(e) =>
                          run(() =>
                            api(`/automation/rules/${r.id}`, {
                              method: 'PATCH',
                              body: { enabled: e.target.checked },
                            })
                          )
                        }
                      />
                      <span className="switch-slider" aria-hidden="true" />
                    </label>
                  </td>
                  {isDirector && (
                    <td className="td-actions">
                      <button
                        className="icon-btn danger"
                        title="Удалить правило"
                        disabled={busy}
                        onClick={() => {
                          if (confirm(`Удалить правило «${r.name}»?`))
                            run(() => api(`/automation/rules/${r.id}`, { method: 'DELETE' }));
                        }}
                      >
                        <Icon name="trash" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="table-card">
        <div className="table-head-bar">
          <span className="card-title">Журнал срабатываний</span>
        </div>
        <div className="settings-block">
          {log.length === 0 && (
            <p className="settings-hint">Срабатываний пока не было.</p>
          )}
          <ul className="automation-log">
            {log.map((l) => (
              <li key={l.id}>
                <span className="td-muted">{fmtTime(l.createdAt)}</span> — {l.details}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}