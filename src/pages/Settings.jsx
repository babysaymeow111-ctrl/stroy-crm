import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { modules } from '../modules.js';
import Icon from '../components/Icon.jsx';

// Настройки компании для директора (этап 3 роадмапа):
// открытый API + вебхуки, тарифы и биллинг, личный ящик для заявок.
export default function Settings() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [hookUrl, setHookUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [addrCopied, setAddrCopied] = useState(false);
  const [mailDetail, setMailDetail] = useState(null);
  const [mailbox, setMailbox] = useState(null);
  const [mbPassword, setMbPassword] = useState('');
  const { company, employees, refreshMe } = useAuth();

  const reload = useCallback(async () => {
    try {
      setData(await api('/settings'));
    } catch (e) {
      setError(e.message);
    }
  }, []);

  // параметры личного ящика для Outlook (IMAP): 404 — ящика нет, блок скрываем
  const reloadMailbox = useCallback(async () => {
    try {
      setMailbox(await api('/settings/mailbox'));
    } catch {
      setMailbox(null);
    }
  }, []);

  useEffect(() => {
    reload();
    reloadMailbox();
  }, [reload, reloadMailbox]);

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

  const toggleMail = (enabled) =>
    run(() => api('/settings/mail-import', { method: 'PATCH', body: { enabled } }));

  // включение/выключение модулей компании прямо в настройках
  const toggleModule = (id, on) =>
    run(async () => {
      const cur = company?.modules || [];
      const next = on ? [...new Set([...cur, id])] : cur.filter((m) => m !== id);
      await api('/settings/modules', { method: 'PATCH', body: { modules: next } });
      await refreshMe();
    });

  const copyAddress = () => {
    navigator.clipboard?.writeText(data.mailInbox?.address || '');
    setAddrCopied(true);
    setTimeout(() => setAddrCopied(false), 1500);
  };

  const openMail = async (id) => {
    try {
      setMailDetail(await api('/settings/mail-inbox/' + id));
    } catch (e) {
      setError(e.message);
    }
  };

  // смена пароля личного ящика (старый пароль не требуется)
  const changeMailboxPassword = () =>
    run(async () => {
      await api('/settings/mailbox', { method: 'PATCH', body: { password: mbPassword } });
      setMbPassword('');
      await reloadMailbox();
    });

  const currentTariff = data.tariffs.find((t) => t.id === data.tariff);
  // возможности текущего тарифа: скрываем/блокируем недоступные разделы
  const feats = currentTariff?.features || {};

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Настройки компании</h1>
          <p className="subtitle">API для партнёров, тариф, личный ящик для заявок</p>
        </div>
      </div>

      {error && <div className="login-error" style={{ marginBottom: 12 }}>{error}</div>}

      {/* ---- Модули компании: включение и выключение ---- */}
      <div className="table-card" style={{ marginBottom: 20 }}>
        <div className="table-head-bar">
          <span className="card-title">Модули компании</span>
        </div>
        <div className="settings-block">
          <p className="settings-hint">
            Включённые модули видны в меню у сотрудников с подходящими правами.
            Выключите модули, которые компании не нужны.
          </p>
          {modules
            .filter((m) => m.id !== 'dashboard')
            .map((m) => (
              <label className="integration-row" key={m.id}>
                <span>
                  <b>{m.title}</b>{' '}
                  <span className="settings-hint">— {m.description}</span>
                  {m.price ? <span className="check-price"> + {m.price} ₽/мес</span> : null}
                </span>
                <input
                  type="checkbox"
                  checked={(company?.modules || []).includes(m.id)}
                  disabled={busy}
                  onChange={(e) => toggleModule(m.id, e.target.checked)}
                />
              </label>
            ))}
        </div>
      </div>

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
          <div className="integration-row" style={{ alignItems: 'flex-start' }}>
            <span>
              <b>Круг автораспределения</b>
              <span className="settings-hint">
                {' '}— между кем распределять новые заявки; ничего не выбрано — между всеми
                сотрудниками с правом «Заявки»
              </span>
              <span className="pool-list">
                {employees.map((e) => {
                  const pool = data.automation?.assignPool ?? [];
                  const on = pool.includes(e.username);
                  return (
                    <label key={e.id} className="pool-item">
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={feats.automation === false}
                        onChange={() =>
                          run(() =>
                            api('/settings/automation', {
                              method: 'PATCH',
                              body: {
                                assignPool: on
                                  ? pool.filter((u) => u !== e.username)
                                  : [...pool, e.username],
                              },
                            })
                          )
                        }
                      />
                      {e.name}
                    </label>
                  );
                })}
              </span>
            </span>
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
                    ['mail', 'Личный ящик для заявок'],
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

      {/* ---- Почта: личный ящик для заявок ---- */}
      <div className="table-card">
        <div className="table-head-bar">
          <span className="card-title">Почта: личный ящик для заявок</span>
        </div>
        <div className="settings-block">
          {feats.mail === false ? (
            <p className="settings-hint">
              Личный ящик для приёма заявок доступен на тарифе «Профи». Перейдите
              на тариф «Профи» в блоке «Тариф» ниже.
            </p>
          ) : (
            <>
              <p className="settings-hint">
                У компании есть свой адрес для приёма заявок. Настройте на своей
                почте переадресацию писем с заявок (например, из VK) на этот адрес —
                письма будут автоматически заводиться в CRM: тема и текст разбираются,
                клиент и телефон извлекаются, ответственный назначается по правилам
                автораспределения. Ящик только принимает письма, отправка не нужна.
              </p>
              <div className="integration-row">
                <span>
                  <b>Адрес ящика</b>
                  <span className="settings-hint"> — переадресуйте на него письма с заявками</span>
                </span>
                <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <code style={{ fontSize: 14 }}>{data.mailInbox?.address}</code>
                  <button className="btn-secondary" disabled={busy} onClick={copyAddress}>
                    {addrCopied ? 'Скопировано' : 'Копировать'}
                  </button>
                </span>
              </div>
              <label className="integration-row">
                <span>
                  <b>Принимать письма и создавать заявки</b>
                  <span className="settings-hint"> — выключите, если заявки временно не нужны</span>
                </span>
                <input
                  type="checkbox"
                  checked={!!data.mailInbox?.enabled}
                  disabled={busy}
                  onChange={(e) => toggleMail(e.target.checked)}
                />
              </label>
              {data.mailInbox?.logs?.length > 0 && (
                <>
                  <h4 className="settings-subtitle" style={{ marginTop: 14 }}>Последние письма</h4>
                  <p className="settings-hint">Нажмите на письмо, чтобы открыть его текст.</p>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Когда</th>
                        <th>От кого</th>
                        <th>Тема</th>
                        <th>Результат</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.mailInbox.logs.map((l) => (
                        <tr
                          key={l.id}
                          style={{ cursor: 'pointer' }}
                          onClick={() => openMail(l.id)}
                          title="Открыть письмо"
                        >
                          <td>{new Date(l.createdAt).toLocaleString('ru-RU')}</td>
                          <td>{l.from || '—'}</td>
                          <td>{l.subject || '—'}</td>
                          <td>{l.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* ---- Почтовый ящик: подключение в Outlook (IMAP) ---- */}
      {mailbox && (
        <div className="table-card" style={{ marginTop: 20 }}>
          <div className="table-head-bar">
            <span className="card-title">Почтовый ящик: подключение в Outlook</span>
          </div>
          <div className="settings-block">
            <p className="settings-hint">
              Ящик компании можно открыть в Outlook и другом почтовом клиенте по
              протоколу IMAP. Подключайтесь как учётную запись IMAP, используя
              параметры ниже: вход по полному адресу ящика и его паролю.
            </p>
            <div className="integration-row">
              <span><b>Адрес ящика (логин)</b></span>
              <code style={{ fontSize: 14 }}>{mailbox.login}</code>
            </div>
            <div className="integration-row">
              <span><b>Сервер IMAP</b></span>
              <code style={{ fontSize: 14 }}>{mailbox.imap?.host}</code>
            </div>
            <div className="integration-row">
              <span><b>Порт</b></span>
              <code style={{ fontSize: 14 }}>{mailbox.imap?.port}</code>
            </div>
            <div className="integration-row">
              <span><b>Шифрование</b></span>
              <span>{mailbox.imap?.tls ? 'STARTTLS (или TLS, порт 993)' : 'нет'}</span>
            </div>
            <div className="integration-row">
              <span>
                <b>Сервер SMTP (отправка)</b>
                <span className="settings-hint"> — мастер учётной записи Outlook проверяет его; те же логин и пароль</span>
              </span>
              <code style={{ fontSize: 14 }}>{mailbox.smtp?.host}</code>
            </div>
            <div className="integration-row">
              <span><b>Порт SMTP</b></span>
              <code style={{ fontSize: 14 }}>{mailbox.smtp?.port} (STARTTLS) или {mailbox.smtp?.port465} (TLS)</code>
            </div>
            {mailbox.password && (
              <div className="integration-row">
                <span>
                  <b>Пароль ящика</b>
                  <span className="settings-hint"> — сгенерирован при первом открытии, сохраните его</span>
                </span>
                <code style={{ fontSize: 14 }}>{mailbox.password}</code>
              </div>
            )}
            <label className="integration-row">
              <span>
                <b>Новый пароль ящика</b>
                <span className="settings-hint"> — задайте свой пароль для входа в Outlook</span>
              </span>
              <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  type="text"
                  value={mbPassword}
                  disabled={busy}
                  placeholder="минимум 4 символа"
                  onChange={(e) => setMbPassword(e.target.value)}
                />
                <button
                  className="btn-secondary"
                  disabled={busy || mbPassword.trim().length < 4}
                  onClick={changeMailboxPassword}
                >
                  Сменить пароль
                </button>
              </span>
            </label>
            {mbPassword === '' && mailbox.hasPassword && (
              <p className="settings-hint">
                В Outlook подключайтесь как IMAP: сервер {mailbox.imap?.host}, порт{' '}
                {mailbox.imap?.port}, логин {mailbox.login} и пароль ящика.
              </p>
            )}
          </div>
        </div>
      )}

      {mailDetail && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 1500 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setMailDetail(null);
          }}
        >
          <div className="modal" style={{ maxWidth: 680 }}>
            <h2 className="modal-title">{mailDetail.subject || 'Письмо'}</h2>
            <p className="settings-hint">
              От: {mailDetail.from || '—'} ·{' '}
              {new Date(mailDetail.createdAt).toLocaleString('ru-RU')} · {mailDetail.status}
            </p>
            <pre
              style={{
                whiteSpace: 'pre-wrap',
                fontFamily: 'inherit',
                fontSize: 14,
                lineHeight: 1.5,
                maxHeight: '55vh',
                overflowY: 'auto',
                background: 'var(--bg, #f6f7f9)',
                border: '1px solid var(--border, #e2e5ea)',
                borderRadius: 8,
                padding: 12,
                margin: '12px 0',
              }}
            >
              {mailDetail.body || 'Текст письма пуст'}
            </pre>
            <div className="modal-actions">
              <button className="btn-secondary" onClick={() => setMailDetail(null)}>
                Закрыть
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}