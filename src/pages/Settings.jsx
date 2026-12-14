import { useCallback, useEffect, useState } from 'react';
import { api, isNative, getApiBase, setApiBase } from '../api/client.js';
import Icon from '../components/Icon.jsx';

// Настройки компании для директора (этап 3 роадмапа):
// открытый API + вебхуки, тарифы и биллинг, интеграции.
export default function Settings() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [hookUrl, setHookUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const native = isNative();
  const [serverUrl, setServerUrl] = useState(native ? getApiBase() : '');
  const [serverSaved, setServerSaved] = useState(false);
  // форма почтового автосбора заявок
  const [mi, setMi] = useState(null);
  const [miResult, setMiResult] = useState('');

  useEffect(() => {
    if (data && !mi) {
      setMi({
        enabled: !!data.mailImport?.enabled,
        imapHost: data.mailImport?.imapHost || '',
        imapPort: data.mailImport?.imapPort || 993,
        secure: data.mailImport?.secure !== false,
        user: data.mailImport?.user || '',
        pass: data.mailImport?.pass || '',
        folder: data.mailImport?.folder || 'INBOX',
      });
    }
  }, [data, mi]);

  const reload = useCallback(async () => {
    try {
      setData(await api('/settings'));
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const run = async (fn) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      await reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!data) {
    return (
      <div className="placeholder">
        <p>{error || 'Загрузка настроек…'}</p>
      </div>
    );
  }

  const copyToken = () => {
    navigator.clipboard?.writeText(data.apiToken);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const saveMail = () =>
    run(() =>
      api('/settings/mail-import', {
        method: 'PATCH',
        body: { ...mi, imapPort: Number(mi.imapPort) || 993 },
      })
    );

  const checkMail = async () => {
    setBusy(true);
    setError('');
    setMiResult('');
    try {
      const r = await api('/settings/mail-import/check', { method: 'POST' });
      setMiResult(
        r.ok
          ? `Проверка завершена: писем просмотрено — ${r.checked}, заведено заявок — ${r.imported}${r.lastError ? `. ${r.lastError}` : ''}`
          : `Ошибка: ${r.error}`
      );
      await reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const currentTariff = data.tariffs.find((t) => t.id === data.tariff);
  // возможности текущего тарифа: скрываем/блокируем недоступные разделы
  const feats = currentTariff?.features || {};

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Настройки компании</h1>
          <p className="subtitle">API для партнёров, тариф, интеграции — этап 3 роадмапа</p>
        </div>
      </div>

      {error && <div className="login-error" style={{ marginBottom: 12 }}>{error}</div>}

      {native && (
        <div className="table-card" style={{ marginBottom: 20 }}>
          <div className="table-head-bar">
            <span className="card-title">Мобильное приложение</span>
          </div>
          <div className="settings-block">
            <p className="settings-hint">
              Адрес сервера с API. В эмуляторе Android — <code>http://10.0.2.2:3001</code>,
              на телефоне — IP компьютера в локальной сети (например{' '}
              <code>http://192.168.1.10:3001</code>).
            </p>
            <div className="webhook-add">
              <input
                className="input"
                placeholder="http://192.168.1.10:3001"
                value={serverUrl}
                onChange={(e) => {
                  setServerUrl(e.target.value);
                  setServerSaved(false);
                }}
              />
              <button
                className="btn-primary"
                onClick={() => {
                  setApiBase(serverUrl.trim());
                  setServerSaved(true);
                }}
              >
                Сохранить
              </button>
            </div>
            {serverSaved && (
              <p className="settings-hint" style={{ marginTop: 8 }}>
                Адрес сохранён. Перезайдите в аккаунт, если данные не обновились.
              </p>
            )}
          </div>
        </div>
      )}

      {/* ---- Открытый API ---- */}
      <div className="table-card" style={{ marginBottom: 20 }}>
        <div className="table-head-bar">
          <span className="card-title">Открытый API</span>
          <button
            className="btn-secondary"
            disabled={busy || feats.api === false}
            onClick={() => run(() => api('/settings/api-token/regenerate', { method: 'POST' }))}
          >
            Обновить ключ
          </button>
        </div>
        <div className="settings-block">
          {feats.api === false && (
            <p className="settings-hint">
              Открытый API и вебхуки доступны на тарифе «Профи». Перейдите на тариф
              «Профи» в блоке «Тариф» ниже.
            </p>
          )}
          <p className="settings-hint">
            Партнёры-подрядчики получают заявки по API: заголовок <code>X-API-Key</code>,
            методы <code>GET/POST /api/v1/leads</code>, <code>PATCH /api/v1/leads/:id</code>.
          </p>
          <div className="token-row">
            <code className="token-value">{data.apiToken}</code>
            <button className="btn-secondary" onClick={copyToken}>
              {copied ? '✓ Скопировано' : 'Копировать'}
            </button>
          </div>

          <h4 className="settings-subtitle">Вебхуки (события: lead.created, lead.status_changed)</h4>
          <div className="webhook-add">
            <input
              className="input"
              placeholder="https://partner.example.com/hook"
              value={hookUrl}
              onChange={(e) => setHookUrl(e.target.value)}
            />
            <button
              className="btn-primary"
              disabled={busy || !hookUrl.trim() || feats.api === false}
              onClick={() =>
                run(async () => {
                  await api('/settings/webhooks', { method: 'POST', body: { url: hookUrl.trim() } });
                  setHookUrl('');
                })
              }
            >
              <Icon name="plus" />
              Добавить
            </button>
          </div>
          <ul className="webhook-list">
            {data.webhooks.length === 0 && <li className="td-muted">Пока нет вебхуков.</li>}
            {data.webhooks.map((w) => (
              <li key={w.id}>
                <code>{w.url}</code>
                <button
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() => run(() => api(`/settings/webhooks/${w.id}/test`, { method: 'POST' }))}
                >
                  Тест
                </button>
                <button
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() => run(() => api(`/settings/webhooks/${w.id}`, { method: 'DELETE' }))}
                >
                  Удалить
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* ---- Автоматизация ---- */}
      <div className="table-card" style={{ marginBottom: 20 }}>
        <div className="table-head-bar">
          <span className="card-title">Автоматизация</span>
        </div>
        <div className="settings-block">
          {feats.automation === false && (
            <p className="settings-hint">
              Автоматизации недоступны на тарифе «Старт». Перейдите на тариф «Бизнес»
              или «Профи» в блоке «Тариф» ниже.
            </p>
          )}
          <label className="integration-row">
            <span>
              <b>Автораспределение заявок</b>
              <span className="settings-hint">
                {' '}— новые заявки без ответственного автоматически назначаются продавцу
              </span>
            </span>
            <input
              type="checkbox"
              checked={data.automation?.autoAssign !== false}
              disabled={busy || feats.automation === false}
              onChange={(e) =>
                run(() =>
                  api('/settings/automation', {
                    method: 'PATCH',
                    body: { autoAssign: e.target.checked },
                  })
                )
              }
            />
          </label>
          <div className="integration-row">
            <span>
              <b>Способ распределения</b>
              <span className="settings-hint">
                {' '}— по очереди или наименее загруженному продавцу
              </span>
            </span>
            <select
              className="input"
              style={{ width: 220 }}
              value={data.automation?.assignMode ?? 'round_robin'}
              disabled={busy || feats.automation === false}
              onChange={(e) =>
                run(() =>
                  api('/settings/automation', {
                    method: 'PATCH',
                    body: { assignMode: e.target.value },
                  })
                )
              }
              aria-label="Способ распределения заявок"
            >
              <option value="round_robin">По очереди</option>
              <option value="least_loaded">Наименее загруженному</option>
            </select>
          </div>
          <div className="integration-row">
            <span>
              <b>«Холодные» заявки</b>
              <span className="settings-hint">
                {' '}— напоминать, если по заявке нет движения N дней
              </span>
            </span>
            <input
              className="input"
              style={{ width: 90 }}
              type="number"
              min="1"
              max="90"
              value={data.automation?.staleDays ?? 7}
              disabled={busy || feats.automation === false}
              onChange={(e) =>
                setData((d) => ({
                  ...d,
                  automation: { ...d.automation, staleDays: Number(e.target.value) },
                }))
              }
              onBlur={(e) => {
                const v = Number(e.target.value);
                if (v > 0 && v !== data.automation?.staleDays)
                  run(() => api('/settings/automation', { method: 'PATCH', body: { staleDays: v } }));
              }}
              aria-label="Дней без движения"
            />
          </div>
        </div>
      </div>

      {/* ---- Тарифы и биллинг ---- */}
      <div className="table-card" style={{ marginBottom: 20 }}>
        <div className="table-head-bar">
          <span className="card-title">Тариф</span>
          <span className="badge-stage stage-open">
            Текущий: {currentTariff?.title || data.tariff} · {currentTariff?.price ?? '—'} ₽/мес
          </span>
        </div>
        <div className="settings-block">
          <div className="tariff-row">
            {data.tariffs.map((t) => (
              <div
                key={t.id}
                className={'tariff-card' + (t.id === data.tariff ? ' current' : '')}
              >
                <div className="tariff-title">{t.title}</div>
                <div className="tariff-price">{t.price} ₽/мес</div>
                <div className="tariff-desc">
                  {t.desc} ·{' '}
                  {t.storageMb >= 1024 ? `${t.storageMb / 1024} ГБ` : `${t.storageMb} МБ`} хранилища
                </div>
                <ul className="tariff-features">
                  <li>
                    {t.userLimit >= 999
                      ? 'Сотрудники без ограничений'
                      : `До ${t.userLimit} сотрудников (включая директора)`}
                  </li>
                  <li>{t.leadLimit ? `До ${t.leadLimit} заявок в месяц` : 'Заявки без лимита'}</li>
                  {[
                    ['app', 'Android-приложение'],
                    ['push', 'Push-уведомления'],
                    ['automation', 'Автоматизации'],
                    ['api', 'Открытый API и вебхуки'],
                    ['integrations', 'Интеграции'],
                  ].map(([key, label]) => (
                    <li key={key} className={t.features?.[key] ? 'yes' : 'no'}>
                      {t.features?.[key] ? '✓' : '✗'} {label}
                    </li>
                  ))}
                </ul>
                {t.id !== data.tariff && (
                  <button
                    className="btn-primary"
                    disabled={busy}
                    onClick={() => run(() => api('/settings/tariff', { method: 'POST', body: { tariff: t.id } }))}
                  >
                    Перейти
                  </button>
                )}
              </div>
            ))}
          </div>
          {data.usage && (
            <div className="tariff-usage">
              <h4 className="settings-subtitle">Использование</h4>
              <div className="usage-row">
                <span>
                  Сотрудники: <b>{data.usage.users}</b> из {data.usage.usersLimit}
                </span>
                <span>
                  Заявки в этом месяце: <b>{data.usage.leadsUsed}</b>
                  {data.usage.leadsLimit ? ` из ${data.usage.leadsLimit}` : ' (без лимита)'}
                </span>
                <span>
                  Хранилище: <b>{data.usage.storageUsedMb} МБ</b> из{' '}
                  {data.usage.storageLimitMb >= 1024
                    ? `${data.usage.storageLimitMb / 1024} ГБ`
                    : `${data.usage.storageLimitMb} МБ`}
                </span>
              </div>
              <p className="settings-hint">
                Тариф {data.usage.tariffPrice} ₽/мес
                {data.usage.modulesPrice > 0 && ` + модули ${data.usage.modulesPrice} ₽/мес`}
                {' '}&rarr; итого <b>{data.usage.monthlyTotal} ₽/мес</b>
              </p>
            </div>
          )}
          {data.invoices.length > 0 && (
            <>
              <h4 className="settings-subtitle">Счета</h4>
              <table className="table">
                <thead>
                  <tr>
                    <th>Период</th>
                    <th>Тариф</th>
                    <th>Сумма</th>
                    <th>Статус</th>
                  </tr>
                </thead>
                <tbody>
                  {data.invoices.map((i) => (
                    <tr key={i.id}>
                      <td>{i.period}</td>
                      <td>{i.tariff}</td>
                      <td>{i.amount} ₽</td>
                      <td>{i.status === 'paid' ? 'Оплачен' : i.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      </div>

      {/* ---- Почта: автосбор заявок ---- */}
      <div className="table-card" style={{ marginBottom: 20 }}>
        <div className="table-head-bar">
          <span className="card-title">Почта: автосбор заявок</span>
          <button className="btn-secondary" disabled={busy} onClick={checkMail}>
            Проверить сейчас
          </button>
        </div>
        <div className="settings-block">
          <p className="settings-hint">
            Письма с заявками (например, из VK) автоматически заводятся в CRM: тема
            и текст разбираются, телефон и клиент извлекаются, ответственный
            назначается по правилам автораспределения. Ящик проверяется каждые 3 минуты.
          </p>
          {mi && (
            <>
              <label className="integration-row">
                <span><b>Включить автосбор</b></span>
                <input
                  type="checkbox"
                  checked={!!mi.enabled}
                  disabled={busy}
                  onChange={(e) => setMi({ ...mi, enabled: e.target.checked })}
                />
              </label>
              <div className="integration-row">
                <span>
                  <b>Сервер IMAP</b>
                  <span className="settings-hint"> — например, imap.mail.ru</span>
                </span>
                <input
                  className="input"
                  style={{ maxWidth: 240 }}
                  placeholder="imap.mail.ru"
                  value={mi.imapHost}
                  disabled={busy}
                  onChange={(e) => setMi({ ...mi, imapHost: e.target.value })}
                />
              </div>
              <div className="integration-row">
                <span>
                  <b>Порт</b>
                  <span className="settings-hint"> — обычно 993 (SSL)</span>
                </span>
                <input
                  className="input"
                  style={{ maxWidth: 120 }}
                  type="number"
                  value={mi.imapPort}
                  disabled={busy}
                  onChange={(e) => setMi({ ...mi, imapPort: e.target.value })}
                />
              </div>
              <div className="integration-row">
                <span>
                  <b>Почта</b>
                  <span className="settings-hint"> — адрес ящика, куда приходят заявки</span>
                </span>
                <input
                  className="input"
                  style={{ maxWidth: 240 }}
                  placeholder="zayavki@company.ru"
                  value={mi.user}
                  disabled={busy}
                  onChange={(e) => setMi({ ...mi, user: e.target.value })}
                />
              </div>
              <div className="integration-row">
                <span>
                  <b>Пароль приложения</b>
                  <span className="settings-hint"> — не пароль от почты, а «пароль приложения» (Mail.ru: Настройки → Аккаунт)</span>
                </span>
                <input
                  className="input"
                  style={{ maxWidth: 240 }}
                  type="password"
                  value={mi.pass}
                  disabled={busy}
                  onChange={(e) => setMi({ ...mi, pass: e.target.value })}
                />
              </div>
              <div style={{ marginTop: 12 }}>
                <button className="btn-primary" disabled={busy} onClick={saveMail}>
                  Сохранить настройки почты
                </button>
              </div>
            </>
          )}
          {miResult && <p className="settings-hint" style={{ marginTop: 8 }}>{miResult}</p>}
          {data.mailImportState?.last_check && (
            <p className="settings-hint">
              Последняя проверка: {new Date(data.mailImportState.last_check).toLocaleString('ru-RU')}; всего заведено заявок: {data.mailImportState.imported_total}
              {data.mailImportState.last_error ? `; ошибка: ${data.mailImportState.last_error}` : ''}
            </p>
          )}
        </div>
      </div>

      {/* ---- Интеграции ---- */}
      <div className="table-card">
        <div className="table-head-bar">
          <span className="card-title">Интеграции</span>
        </div>
        <div className="settings-block">
          {feats.integrations === false && (
            <p className="settings-hint">
              Интеграции доступны на тарифе «Профи». Перейдите на тариф «Профи»
              в блоке «Тариф» ниже.
            </p>
          )}
          <p className="settings-hint">
            Демо-подключение внешних сервисов: статусы хранятся у компании.
          </p>
          {[
            ['phone', 'Телефония', 'Запись входящих звонков и привязка к заявкам'],
            ['email', 'E-mail-переписка', 'Письма клиентов автоматически падают в обсуждение заявки'],
            ['oneC', '1С', 'Счета и оплаты из бухгалтерии'],
            ['esign', 'Электронная подпись', 'Подписание договоров и актов онлайн'],
          ].map(([key, title, desc]) => (
            <label key={key} className="integration-row">
              <span>
                <b>{title}</b>
                <span className="settings-hint"> — {desc}</span>
              </span>
              <input
                type="checkbox"
                checked={!!data.integrations[key]}
                disabled={busy || feats.integrations === false}
                onChange={(e) =>
                  run(() =>
                    api('/settings/integrations', {
                      method: 'PATCH',
                      body: { [key]: e.target.checked },
                    })
                  )
                }
              />
            </label>
          ))}
        </div>
      </div>
    </>
  );
}