import { useCallback, useEffect, useState } from 'react';
import {
  fetchPurchases,
  createPurchase,
  patchPurchase,
  deletePurchase,
} from '../../api/modulesApi.js';
import Icon from '../../components/Icon.jsx';
import LeadSelect from '../../components/LeadSelect.jsx';

const STATUS_LABELS = {
  needed: { label: 'Требуется', cls: 'stage-open' },
  ordered: { label: 'Заказано', cls: 'stage-dept' },
  delivered: { label: 'Поставлено', cls: 'stage-won' },
};

const fmtDate = (iso) =>
  iso
    ? new Date(iso).toLocaleDateString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      })
    : '—';

export default function PurchasesModule() {
  const [purchases, setPurchases] = useState([]);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    title: '',
    supplier: '',
    qty: '',
    neededDate: '',
    object: '',
    amount: '',
    comment: '',
    leadId: null,
  });

  const reload = useCallback(async () => {
    try {
      setPurchases(await fetchPurchases());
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
      await createPurchase(form);
      setShowForm(false);
      setForm({ title: '', supplier: '', qty: '', neededDate: '', object: '', amount: '', comment: '', leadId: null });
      await reload();
    } catch (e) {
      setError(e.message);
    }
  };

  const remove = async (p) => {
    if (!confirm(`Удалить заявку «${p.title}»?`)) return;
    try {
      await deletePurchase(p.id);
      await reload();
    } catch (e) {
      setError(e.message);
    }
  };

  const changeStatus = async (p, status) => {
    try {
      await patchPurchase(p.id, { status });
      await reload();
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Закупки и поставки</h1>
          <p className="subtitle">
            Что нужно на объект, у кого заказано и когда привезут.
          </p>
        </div>
        <button className="btn-primary" onClick={() => setShowForm(true)}>
          <Icon name="plus" />
          Новая заявка
        </button>
      </div>

      {error && <div className="login-error">{error}</div>}

      <div className="table-card">
        <table>
          <thead>
            <tr>
              <th>Что закупить</th>
              <th>Поставщик</th>
              <th>Количество</th>
              <th>Срок</th>
              <th>Статус</th>
              <th aria-label="Действия" />
            </tr>
          </thead>
          <tbody>
            {purchases.length === 0 && (
              <tr>
                <td className="empty-cell" colSpan={6}>
                  Заявок на закупки пока нет.
                </td>
              </tr>
            )}
            {purchases.map((p) => (
              <tr key={p.id}>
                <td>
                  <div className="td-strong">{p.title}</div>
                  {p.object && <div className="td-small">Объект: {p.object}</div>}
                  {p.leadTitle && <div className="td-small">Заявка: {p.leadTitle}</div>}
                  {p.comment && <div className="td-small">{p.comment}</div>}
                  <div className="td-small">Заявил: {p.createdBy}</div>
                </td>
                <td className="td-muted">{p.supplier || '—'}</td>
                <td className="td-muted">
                  {p.qty || '—'}
                  {p.amount ? <div className="td-small">{Math.round(p.amount).toLocaleString('ru-RU')} ₽</div> : null}
                </td>
                <td className="td-muted">{fmtDate(p.neededDate)}</td>
                <td>
                  <select
                    className="status-select"
                    value={p.status}
                    onChange={(e) => changeStatus(p, e.target.value)}
                    aria-label="Статус закупки"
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
                    title="Удалить заявку"
                    onClick={() => remove(p)}
                  >
                    <Icon name="trash" />
                  </button>
                </td>
              </tr>
            ))}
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
            <h2 className="modal-title">Новая заявка на закупку</h2>
            <div className="form-grid">
              <label className="field">
                <span>Что закупить *</span>
                <input
                  value={form.title}
                  onChange={(e) => setField('title', e.target.value)}
                  placeholder="Например: Профнастил НС-30, оцинкованный"
                />
              </label>
              <label className="field">
                <span>Поставщик</span>
                <input
                  value={form.supplier}
                  onChange={(e) => setField('supplier', e.target.value)}
                  placeholder="Магазин или компания"
                />
              </label>
              <label className="field">
                <span>Количество</span>
                <input
                  value={form.qty}
                  onChange={(e) => setField('qty', e.target.value)}
                  placeholder="Например: 120 м², 24 шт."
                />
              </label>
              <label className="field">
                <span>Срок нужен к</span>
                <input
                  type="date"
                  value={form.neededDate}
                  onChange={(e) => setField('neededDate', e.target.value)}
                />
              </label>
              <label className="field">
                <span>Объект</span>
                <input
                  value={form.object}
                  onChange={(e) => setField('object', e.target.value)}
                />
              </label>
              <label className="field">
                <span>Сумма, ₽</span>
                <input
                  type="number"
                  min="0"
                  value={form.amount}
                  onChange={(e) => setField('amount', e.target.value)}
                  placeholder="Для расчёта прибыли по объектам"
                />
              </label>
              <label className="field">
                <span>Комментарий</span>
                <input
                  value={form.comment}
                  onChange={(e) => setField('comment', e.target.value)}
                  placeholder="Требования, номер счёта и т.п."
                />
              </label>
              <LeadSelect
                value={form.leadId}
                onChange={(v, lead) =>
                  setForm((f) => ({
                    ...f,
                    leadId: v,
                    // объект подтягивается из заявки
                    object: lead && lead.object ? lead.object : f.object,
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