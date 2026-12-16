import { useCallback, useEffect, useState } from 'react';
import {
  fetchObjects,
  createObject,
  patchObject,
  deleteObject,
} from '../../api/modulesApi.js';
import Icon from '../../components/Icon.jsx';
import LeadSelect from '../../components/LeadSelect.jsx';

const STATUS_LABELS = {
  planned: { label: 'Планируется', cls: 'stage-open' },
  active: { label: 'В работе', cls: 'stage-dept' },
  done: { label: 'Сдан', cls: 'stage-won' },
};

const fmtDate = (iso) =>
  iso
    ? new Date(iso).toLocaleDateString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      })
    : '—';

export default function ObjectsModule() {
  const [objects, setObjects] = useState([]);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    name: '',
    address: '',
    startDate: '',
    endDate: '',
    comment: '',
    leadId: null,
  });

  const reload = useCallback(async () => {
    try {
      setObjects(await fetchObjects());
      setError('');
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    reload();
    const t = setInterval(reload, 5000);
    return () => clearInterval(t);
  }, [reload]);

  const setField = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const save = async () => {
    try {
      await createObject(form);
      setShowForm(false);
      setForm({ name: '', address: '', startDate: '', endDate: '', comment: '', leadId: null });
      await reload();
    } catch (e) {
      setError(e.message);
    }
  };

  const remove = async (o) => {
    if (!confirm(`Удалить объект «${o.name}»?`)) return;
    try {
      await deleteObject(o.id);
      await reload();
    } catch (e) {
      setError(e.message);
    }
  };

  const changeStatus = async (o, status) => {
    try {
      await patchObject(o.id, { status });
      await reload();
    } catch (e) {
      setError(e.message);
    }
  };

  const today = new Date().setHours(0, 0, 0, 0);

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Объекты и календарь</h1>
          <p className="subtitle">
            Реестр объектов, плановые сроки начала и окончания работ.
          </p>
        </div>
        <button className="btn-primary" onClick={() => setShowForm(true)}>
          <Icon name="plus" />
          Новый объект
        </button>
      </div>

      {error && <div className="login-error">{error}</div>}

      <div className="table-card">
        <table>
          <thead>
            <tr>
              <th>Объект</th>
              <th>Адрес</th>
              <th>Сроки</th>
              <th>Статус</th>
              <th aria-label="Действия" />
            </tr>
          </thead>
          <tbody>
            {objects.length === 0 && (
              <tr>
                <td className="empty-cell" colSpan={5}>
                  Объектов пока нет. Добавьте первый.
                </td>
              </tr>
            )}
            {objects.map((o) => {
              const late =
                o.status !== 'done' && o.endDate && new Date(o.endDate).getTime() < today;
              return (
                <tr key={o.id}>
                  <td>
                    <div className="td-strong">{o.name}</div>
                    {o.leadTitle && <div className="td-small">Заявка: {o.leadTitle}</div>}
                    {o.comment && <div className="td-small">{o.comment}</div>}
                    <div className="td-small">Вёл: {o.createdBy}</div>
                  </td>
                  <td className="td-muted">{o.address || '—'}</td>
                  <td className={'td-muted' + (late ? ' td-danger' : '')}>
                    {fmtDate(o.startDate)} — {fmtDate(o.endDate)}
                    {late && <div className="td-small">Срок вышел</div>}
                  </td>
                  <td>
                    <select
                      className="status-select"
                      value={o.status}
                      onChange={(e) => changeStatus(o, e.target.value)}
                      aria-label="Статус объекта"
                    >
                      {Object.entries(STATUS_LABELS).map(([id, s]) => (
                        <option key={id} value={id}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="td-actions">
                    <button
                      className="icon-btn danger"
                      title="Удалить объект"
                      onClick={() => remove(o)}
                    >
                      <Icon name="trash" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {showForm && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowForm(false);
          }}
        >
          <div className="modal" style={{ maxWidth: 640 }}>
            <h2 className="modal-title">Новый объект</h2>
            <div className="form-grid">
              <label className="field">
                <span>Название объекта *</span>
                <input
                  value={form.name}
                  onChange={(e) => setField('name', e.target.value)}
                  placeholder="Например: Забор, Коледино уч. 14"
                />
              </label>
              <label className="field">
                <span>Адрес</span>
                <input
                  value={form.address}
                  onChange={(e) => setField('address', e.target.value)}
                />
              </label>
              <label className="field">
                <span>Начало работ</span>
                <input
                  type="date"
                  value={form.startDate}
                  onChange={(e) => setField('startDate', e.target.value)}
                />
              </label>
              <label className="field">
                <span>Окончание работ</span>
                <input
                  type="date"
                  value={form.endDate}
                  onChange={(e) => setField('endDate', e.target.value)}
                />
              </label>
              <label className="field">
                <span>Примечание</span>
                <input
                  value={form.comment}
                  onChange={(e) => setField('comment', e.target.value)}
                  placeholder="Заказчик, контакты прораба и т.п."
                />
              </label>
              <LeadSelect
                value={form.leadId}
                onChange={(v, lead) =>
                  setForm((f) => ({
                    ...f,
                    leadId: v,
                    // название объекта и заказчик подтягиваются из заявки
                    name: lead ? lead.object || lead.title : f.name,
                    comment: lead && lead.client ? lead.client : f.comment,
                  }))
                }
              />
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowForm(false)}
              >
                Отмена
              </button>
              <button type="button" className="btn-primary" onClick={save}>
                Добавить
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}