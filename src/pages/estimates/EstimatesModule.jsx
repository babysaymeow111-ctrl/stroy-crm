import { useCallback, useEffect, useState } from 'react';
import {
  fetchEstimates,
  fetchEstimate,
  createEstimate,
  patchEstimate,
  deleteEstimate,
} from '../../api/modulesApi.js';
import { api } from '../../api/client.js';
import Icon from '../../components/Icon.jsx';
import LeadSelect from '../../components/LeadSelect.jsx';

const STATUS_LABELS = {
  draft: { label: 'Черновик', cls: 'stage-open' },
  sent: { label: 'Отправлена клиенту', cls: 'stage-open' },
  approved: { label: 'Согласована', cls: 'stage-won' },
  rejected: { label: 'Отклонена', cls: 'stage-lost' },
};

const money = (n) =>
  (Number(n) || 0).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽';

const fmtDate = (iso) =>
  new Date(iso).toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

const emptyItem = () => ({ name: '', unit: 'шт.', qty: 1, price: 0 });

export default function EstimatesModule() {
  const [estimates, setEstimates] = useState([]);
  const [error, setError] = useState('');
  // модалка: null закрыта, {} новая, {id,...} правка (items подгружаются)
  const [modal, setModal] = useState(null);
  const [items, setItems] = useState([]);
  const [saving, setSaving] = useState(false);

  const reload = useCallback(async () => {
    try {
      setEstimates(await fetchEstimates());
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

  const openNew = () => {
    setItems([emptyItem()]);
    setModal({ title: '', client: '', object: '', leadId: null, isNew: true });
  };

  const openEdit = async (est) => {
    try {
      const full = await fetchEstimate(est.id);
      setModal({ ...full, isNew: false });
      setItems(full.items.map((i) => ({ ...i })));
    } catch (e) {
      setError(e.message);
    }
  };

  const setField = (k, v) => setModal((m) => ({ ...m, [k]: v }));

  const setItem = (idx, k, v) =>
    setItems((arr) => arr.map((it, i) => (i === idx ? { ...it, [k]: v } : it)));

  const total = items.reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.price) || 0), 0);

  const save = async () => {
    setSaving(true);
    try {
      if (modal.isNew) {
        await createEstimate({ ...modal, items });
      } else {
        await patchEstimate(modal.id, {
          title: modal.title,
          client: modal.client,
          object: modal.object,
          leadId: modal.leadId || null,
          items,
        });
      }
      setModal(null);
      await reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (est) => {
    if (!confirm(`Удалить смету «${est.title}»?`)) return;
    try {
      await deleteEstimate(est.id);
      await reload();
    } catch (e) {
      setError(e.message);
    }
  };

  const changeStatus = async (est, status) => {
    try {
      await patchEstimate(est.id, { status });
      await reload();
    } catch (e) {
      setError(e.message);
    }
  };

  // план закупок: каждая позиция сметы → заявка в закупки (батч 6)
  const [planBusy, setPlanBusy] = useState('');
  const makePurchasePlan = async (est) => {
    if (!confirm(`Создать заявки на закупку по каждой позиции сметы «${est.title}»?`)) return;
    setPlanBusy(est.id);
    try {
      const r = await api(`/estimates/${est.id}/purchase-plan`, { method: 'POST' });
      alert(`Создано заявок на закупку: ${r.created}`);
    } catch (e) {
      setError(e.message);
    } finally {
      setPlanBusy('');
    }
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Сметы и калькуляции</h1>
          <p className="subtitle">
            Позиции, количество, цена — итог считается автоматически.
          </p>
        </div>
        <button className="btn-primary" onClick={openNew}>
          <Icon name="plus" />
          Новая смета
        </button>
      </div>

      {error && <div className="login-error">{error}</div>}

      <div className="table-card">
        <table>
          <thead>
            <tr>
              <th>Смета</th>
              <th>Позиций</th>
              <th>Сумма</th>
              <th>Статус</th>
              <th>Создана</th>
              <th aria-label="Действия" />
            </tr>
          </thead>
          <tbody>
            {estimates.length === 0 && (
              <tr>
                <td className="empty-cell" colSpan={6}>
                  Смет пока нет. Нажмите «Новая смета».
                </td>
              </tr>
            )}
            {estimates.map((est) => {
              const st = STATUS_LABELS[est.status] || STATUS_LABELS.draft;
              return (
                <tr key={est.id}>
                  <td>
                    <div className="td-strong">{est.title}</div>
                    {est.client && <div className="td-small">{est.client}</div>}
                    {est.object && <div className="td-small">{est.object}</div>}
                    {est.leadTitle && (
                      <div className="td-small">Заявка: {est.leadTitle}</div>
                    )}
                    <div className="td-small">Автор: {est.createdBy}</div>
                  </td>
                  <td className="td-muted">{est.itemCount}</td>
                  <td className="td-strong">{money(est.total)}</td>
                  <td>
                    <select
                      className="status-select"
                      value={est.status}
                      onChange={(e) => changeStatus(est, e.target.value)}
                      aria-label="Статус сметы"
                    >
                      {Object.entries(STATUS_LABELS).map(([id, s]) => (
                        <option key={id} value={id}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="td-muted">{fmtDate(est.createdAt)}</td>
                  <td className="td-actions">
                    <button
                      className="icon-btn"
                      title={planBusy === est.id ? 'Создаю план…' : 'План закупок по смете'}
                      disabled={planBusy === est.id}
                      onClick={() => makePurchasePlan(est)}
                    >
                      <Icon name="purchases" />
                    </button>
                    <button
                      className="icon-btn"
                      title="Открыть и изменить"
                      onClick={() => openEdit(est)}
                    >
                      <Icon name="edit" />
                    </button>
                    <button
                      className="icon-btn danger"
                      title="Удалить смету"
                      onClick={() => remove(est)}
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

      {modal && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setModal(null);
          }}
        >
          <div className="modal" style={{ maxWidth: 760 }}>
            <h2 className="modal-title">
              {modal.isNew ? 'Новая смета' : 'Смета'}
            </h2>

            <div className="form-grid">
              <label className="field">
                <span>Название сметы *</span>
                <input
                  value={modal.title}
                  onChange={(e) => setField('title', e.target.value)}
                  placeholder="Например: Забор из профнастила, Коледино"
                />
              </label>
              <label className="field">
                <span>Заказчик</span>
                <input
                  value={modal.client}
                  onChange={(e) => setField('client', e.target.value)}
                />
              </label>
              <label className="field">
                <span>Объект</span>
                <input
                  value={modal.object}
                  onChange={(e) => setField('object', e.target.value)}
                />
              </label>
              <LeadSelect
                value={modal.leadId}
                onChange={(v, lead) =>
                  setModal((m) => ({
                    ...m,
                    leadId: v,
                    // объект и заказчик подтягиваются из заявки
                    object: lead && lead.object ? lead.object : m.object,
                    client: lead && lead.client ? lead.client : m.client,
                  }))
                }
              />
            </div>

            <table className="items-table">
              <thead>
                <tr>
                  <th style={{ width: '34%' }}>Позиция</th>
                  <th style={{ width: '12%' }}>Ед.</th>
                  <th style={{ width: '14%' }}>Кол-во</th>
                  <th style={{ width: '16%' }}>Цена, ₽</th>
                  <th style={{ width: '18%' }}>Сумма</th>
                  <th aria-label="Действия" />
                </tr>
              </thead>
              <tbody>
                {items.map((it, idx) => (
                  <tr key={idx}>
                    <td>
                      <input
                        value={it.name}
                        onChange={(e) => setItem(idx, 'name', e.target.value)}
                        placeholder="Наименование"
                      />
                    </td>
                    <td>
                      <input
                        value={it.unit}
                        onChange={(e) => setItem(idx, 'unit', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={it.qty}
                        onChange={(e) => setItem(idx, 'qty', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={it.price}
                        onChange={(e) => setItem(idx, 'price', e.target.value)}
                      />
                    </td>
                    <td className="td-strong">
                      {money((Number(it.qty) || 0) * (Number(it.price) || 0))}
                    </td>
                    <td>
                      <button
                        className="icon-btn danger"
                        title="Удалить позицию"
                        onClick={() =>
                          setItems((arr) => arr.filter((_, i) => i !== idx))
                        }
                      >
                        <Icon name="trash" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="modal-actions-between">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setItems((arr) => [...arr, emptyItem()])}
              >
                <Icon name="plus" />
                Добавить позицию
              </button>
              <div className="td-strong" style={{ fontSize: 16 }}>
                Итого: {money(total)}
              </div>
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setModal(null)}
              >
                Отмена
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={saving}
                onClick={save}
              >
                {saving ? 'Сохранение…' : 'Сохранить смету'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}