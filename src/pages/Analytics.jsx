import { useCallback, useEffect, useState } from 'react';
import { api, getApiBase, getToken } from '../api/client.js';

const fmtRub = (n) =>
  Math.round(Number(n) || 0).toLocaleString('ru-RU') + ' ₽';

const monthLabel = (key) => {
  const [y, m] = key.split('-');
  const names = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  return names[Number(m) - 1] + ' ' + y.slice(2);
};

const RISK_LABELS = {
  ok: { label: 'В графике', cls: 'bi-risk-ok' },
  overdue: { label: 'Просрочен прогноз', cls: 'bi-risk-over' },
  deadline_risk: { label: 'Риск дедлайна', cls: 'bi-risk-warn' },
};

// BI-аналитика для директора (роадмап 2.0, батч 5–6)
export default function Analytics() {
  const [data, setData] = useState(null);
  const [forecast, setForecast] = useState(null);
  const [error, setError] = useState('');
  const [drill, setDrill] = useState(null); // {status,label,rows}
  const [drillError, setDrillError] = useState('');
  const [reportBusy, setReportBusy] = useState(false);

  const load = useCallback(() => {
    api('/bi/overview').then(setData).catch((e) => setError(e.message));
    api('/bi/forecast').then(setForecast).catch(() => setForecast(null));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openDrill = async (stage) => {
    setDrillError('');
    setDrill({ status: stage.id, label: stage.label, rows: null });
    try {
      const rows = await api(`/bi/drill?status=${encodeURIComponent(stage.id)}`);
      setDrill({ status: stage.id, label: stage.label, rows });
    } catch (e) {
      setDrillError(e.message);
      setDrill(null);
    }
  };

  const downloadReport = async () => {
    setReportBusy(true);
    setError('');
    try {
      const res = await fetch(`${getApiBase()}/api/bi/report`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + (getToken() || ''),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error('Не удалось сформировать отчёт');
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `report-${new Date().toISOString().slice(0, 7)}.docx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) {
      setError(e.message);
    } finally {
      setReportBusy(false);
    }
  };

  if (error && !data) return <div className="placeholder"><p>{error}</p></div>;
  if (!data) return <div className="placeholder"><p>Загружаю аналитику…</p></div>;

  const maxFunnel = Math.max(1, ...data.funnel.map((f) => f.count));
  const maxMonth = Math.max(1, ...data.months.map((m) => Math.max(m.created, m.done)));

  return (
    <div className="bi-page">
      {error && <div className="login-error">{error}</div>}

      <div className="bi-actions">
        <button className="btn-primary" onClick={downloadReport} disabled={reportBusy}>
          {reportBusy ? 'Формирую…' : '📄 Отчёт директору (.docx)'}
        </button>
        <button className="btn-secondary" onClick={load}>Обновить</button>
      </div>

      <section className="panel bi-section">
        <h2>Воронка продаж</h2>
        <p className="settings-hint">
          Показано число заявок, дошедших до этапа или дальше. Нажмите на этап — список заявок.
        </p>
        <div className="bi-funnel">
          {data.funnel.map((f) => (
            <button key={f.id} className="bi-funnel-row" onClick={() => openDrill(f)}>
              <span className="bi-funnel-label">{f.label}</span>
              <span className="bi-funnel-bar-wrap">
                <span
                  className="bi-funnel-bar"
                  style={{ width: `${Math.max(2, (f.count / maxFunnel) * 100)}%` }}
                />
              </span>
              <span className="bi-funnel-count">{f.count}</span>
              <span className="bi-funnel-conv">
                {f.conversion != null ? `${f.conversion}%` : '—'}
              </span>
            </button>
          ))}
        </div>
        {data.lost > 0 && (
          <p className="settings-hint">Проиграно всего: {data.lost}</p>
        )}
        {drillError && <div className="login-error">{drillError}</div>}
        {drill && (
          <div className="bi-drill">
            <div className="bi-drill-head">
              <strong>Этап «{drill.label}»</strong>
              <button className="btn-secondary" onClick={() => setDrill(null)}>Закрыть</button>
            </div>
            {!drill.rows && <p className="settings-hint">Загружаю…</p>}
            {drill.rows && drill.rows.length === 0 && (
              <p className="settings-hint">На этом этапе заявок нет.</p>
            )}
            {drill.rows && drill.rows.length > 0 && (
              <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Заявка</th>
                    <th>Клиент</th>
                    <th>Менеджер</th>
                    <th>Сумма сметы</th>
                  </tr>
                </thead>
                <tbody>
                  {drill.rows.map((r) => (
                    <tr key={r.id}>
                      <td>{r.title}</td>
                      <td className="td-muted">{r.client || '—'}</td>
                      <td className="td-muted">{r.ownerName}</td>
                      <td>{r.amount ? fmtRub(r.amount) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="panel bi-section">
        <h2>Прибыль по объектам (P&L)</h2>
        <p className="settings-hint">
          Выручка — утверждённые сметы. Расходы — закупки с указанной суммой.
        </p>
        {data.pnl.length === 0 ? (
          <p className="settings-hint">Данных пока нет: утвердите смету или укажите сумму закупки.</p>
        ) : (
          <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Объект</th>
                <th>Выручка</th>
                <th>Расходы</th>
                <th>Прибыль</th>
              </tr>
            </thead>
            <tbody>
              {data.pnl.map((p) => (
                <tr key={p.object}>
                  <td>{p.object}</td>
                  <td>{fmtRub(p.revenue)}</td>
                  <td>{fmtRub(p.expenses)}</td>
                  <td className={p.profit >= 0 ? 'bi-pos' : 'bi-neg'}>{fmtRub(p.profit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </section>

      <section className="panel bi-section">
        <h2>Менеджеры</h2>
        <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>Имя</th>
              <th>Всего заявок</th>
              <th>Выиграно</th>
              <th>Выручка</th>
            </tr>
          </thead>
          <tbody>
            {data.managers.map((m) => (
              <tr key={m.name}>
                <td>{m.name}</td>
                <td>{m.total}</td>
                <td>{m.done}</td>
                <td>{fmtRub(m.revenue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>

      <section className="panel bi-section">
        <h2>Прогноз сроков</h2>
        <p className="settings-hint">
          {forecast && forecast.avgCycleDays
            ? `Средний цикл выигранных заявок: ${forecast.avgCycleDays} дн. Прогноз даты завершения — creation + средний цикл.`
            : 'Пока нет выигранных заявок — базой для прогноза служит средний цикл.'}
        </p>
        {forecast && forecast.rows && forecast.rows.length === 0 && (
          <p className="settings-hint">Активных заявок нет.</p>
        )}
        {forecast && forecast.rows && forecast.rows.length > 0 && (
          <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Заявка</th>
                <th>Статус</th>
                <th>Дедлайн</th>
                <th>Прогноз завершения</th>
                <th>Риск</th>
              </tr>
            </thead>
            <tbody>
              {forecast.rows.map((r) => {
                const rk = RISK_LABELS[r.risk] || RISK_LABELS.ok;
                return (
                  <tr key={r.id}>
                    <td>
                      <div className="td-strong">{r.title}</div>
                      {r.client && <div className="td-small">{r.client}</div>}
                    </td>
                    <td className="td-muted">{r.status}</td>
                    <td className="td-muted">{r.deadline ? r.deadline.slice(0, 10) : '—'}</td>
                    <td>{r.forecastDate || '—'}</td>
                    <td>
                      <span className={'bi-risk ' + rk.cls}>{rk.label}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        )}
      </section>

      <section className="panel bi-section">
        <h2>Динамика за 6 месяцев</h2>
        <div className="bi-months">
          {data.months.map((m) => (
            <div key={m.month} className="bi-month">
              <div className="bi-month-bars">
                <span
                  className="bi-month-bar created"
                  style={{ height: `${Math.max(2, (m.created / maxMonth) * 100)}px` }}
                  title={`Создано: ${m.created}`}
                />
                <span
                  className="bi-month-bar done"
                  style={{ height: `${Math.max(2, (m.done / maxMonth) * 100)}px` }}
                  title={`Выиграно: ${m.done}`}
                />
              </div>
              <span className="bi-month-label">{monthLabel(m.month)}</span>
            </div>
          ))}
        </div>
        <p className="settings-hint">
          <span className="bi-legend created" /> создано &nbsp;
          <span className="bi-legend done" /> выиграно
        </p>
      </section>
    </div>
  );
}