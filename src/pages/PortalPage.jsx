import { useCallback, useEffect, useRef, useState } from 'react';
import { api, getApiBase } from '../api/client.js';
import BimViewer from '../components/BimViewer.jsx';

const STATUS_LABELS = {
  new: 'Новая', work: 'В работе', legal: 'У юриста', quote: 'Смета отправлена',
  contract: 'Договор отправлен', accounting: 'У бухгалтера',
  construction: 'Строительство', done: 'Готово', lost: 'Отменена',
};

function fmtTime(iso) {
  return new Date(iso).toLocaleString('ru-RU', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

function fmtMoney(v) {
  return Number(v).toLocaleString('ru-RU') + ' ₽';
}

export default function PortalPage({ token }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [msgText, setMsgText] = useState('');
  const [sending, setSending] = useState(false);
  const [signName, setSignName] = useState('');
  const [showSign, setShowSign] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [showPay, setShowPay] = useState(false);
  const [viewerDoc, setViewerDoc] = useState(null);
  const chatRef = useRef(null);

  const fileUrl = (docId) =>
    getApiBase() + `/api/portal/${encodeURIComponent(token)}/files/${docId}`;

  const reload = useCallback(() => {
    api(`/portal/${encodeURIComponent(token)}`)
      .then((d) => {
        setData(d);
        setError('');
      })
      .catch((e) => setError(e.message));
  }, [token]);

  useEffect(() => {
    reload();
  }, [reload]);

  useEffect(() => {
    if (chatRef.current) {
      chatRef.current.scrollTop = chatRef.current.scrollHeight;
    }
  }, [data && data.messages.length]);

  // автообновление чата каждые 20 секунд
  useEffect(() => {
    const t = setInterval(reload, 20000);
    return () => clearInterval(t);
  }, [reload]);

  const post = async (path, body) => {
    setSending(true);
    try {
      await api(`/portal/${encodeURIComponent(token)}/${path}`, {
        method: 'POST',
        body,
      });
      await reload();
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setSending(false);
    }
  };

  if (error && !data) {
    return (
      <div className="portal-page">
        <div className="portal-card portal-error">
          <h1>СтройCRM — портал клиента</h1>
          <p>{error}</p>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="portal-page">
        <div className="portal-card">
          <p className="settings-hint">Загружаю портал…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="portal-page">
      <div className="portal-card">
        <div className="portal-header">
          <div className="brand">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="2" y="2" width="20" height="20" rx="4" fill="#050505" />
              <path d="M7 17L17 7V11.5L11.5 17H7Z" fill="#ffffff" />
            </svg>
            <span className="brand-name">СтройCRM</span>
          </div>
          <div className="brand-company">{data.company}</div>
        </div>

        <h1 className="portal-title">{data.lead.title}</h1>
        {data.lead.object && <p className="portal-subtitle">Объект: {data.lead.object}</p>}

        {data.isLost ? (
          <div className="portal-lost">Заявка закрыта</div>
        ) : (
          <div className="portal-stages" aria-label="Прогресс">
            {data.stages.map((label, i) => (
              <div
                key={label}
                className={
                  'portal-stage' + (i <= data.stageIndex ? ' done' : '')
                }
              >
                <span className="portal-stage-dot" aria-hidden="true" />
                <span className="portal-stage-label">{label}</span>
              </div>
            ))}
          </div>
        )}

        <p className="portal-manager">
          Ваш менеджер: <strong>{data.managerName}</strong>
        </p>

        <section className="portal-section">
          <h2>Чат с менеджером</h2>
          <div className="portal-chat" ref={chatRef}>
            {data.messages.length === 0 && (
              <p className="settings-hint">
                Сообщений пока нет. Напишите менеджеру — он увидит его в CRM.
              </p>
            )}
            {data.messages.map((m) => (
              <div
                key={m.id}
                className={'portal-msg' + (m.fromMe ? ' mine' : '')}
              >
                <div className="portal-msg-text">{m.text}</div>
                <div className="portal-msg-time">{fmtTime(m.createdAt)}</div>
              </div>
            ))}
          </div>
          <form
            className="portal-chat-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!msgText.trim()) return;
              const ok = await post('messages', { text: msgText.trim() });
              if (ok) setMsgText('');
            }}
          >
            <input
              value={msgText}
              onChange={(e) => setMsgText(e.target.value)}
              placeholder="Ваше сообщение…"
              maxLength={2000}
            />
            <button className="btn-primary" type="submit" disabled={sending || !msgText.trim()}>
              Отправить
            </button>
          </form>
        </section>

        {(data.documents || []).length > 0 && (
          <section className="portal-section">
            <h2>Документы и прогулка по объекту</h2>
            <div className="doc-list">
              {data.documents.map((d) => (
                <div className="doc-row" key={d.id}>
                  <div className="doc-info">
                    <div className="doc-name">{d.name}</div>
                    <div className="doc-meta">{d.uploadedBy}</div>
                  </div>
                  <div className="doc-actions">
                    {/\.(glb|bimx)$/i.test(d.name) && (
                      <button
                        className="btn-secondary"
                        onClick={() => setViewerDoc(d)}
                      >
                        3D-прогулка
                      </button>
                    )}
                    {/\.pdf$/i.test(d.name) && (
                      <a
                        className="btn-secondary"
                        href={fileUrl(d.id)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Открыть
                      </a>
                    )}
                    {!/\.glb$/i.test(d.name) && (
                      <a className="btn-secondary" href={fileUrl(d.id)} download={d.name}>
                        Скачать
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <p className="portal-hint">
              Прогулку по объекту смотрите прямо в браузере — кнопка «3D-прогулка»
              у файлов .bimx и .glb.
            </p>
          </section>
        )}

        <section className="portal-section">
          <h2>Документы</h2>
          {data.signature ? (
            <div className="portal-signed">
              ✅ Подписано: <strong>{data.signature.name}</strong>, {fmtTime(data.signature.at)}
            </div>
          ) : showSign ? (
            <form
              className="portal-inline-form"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!signName.trim()) return;
                const ok = await post('sign', { name: signName.trim() });
                if (ok) {
                  setShowSign(false);
                  setSignName('');
                }
              }}
            >
              <input
                value={signName}
                onChange={(e) => setSignName(e.target.value)}
                placeholder="Имя и фамилия"
                autoFocus
              />
              <button className="btn-primary" type="submit" disabled={sending}>
                Подписать
              </button>
              <button className="btn-secondary" type="button" onClick={() => setShowSign(false)}>
                Отмена
              </button>
            </form>
          ) : (
            <button
              className="btn-secondary"
              onClick={() => setShowSign(true)}
              disabled={sending}
            >
              ✍️ Подписать онлайн
            </button>
          )}
          <p className="portal-hint">Демо-подпись: менеджер получит уведомление.</p>
        </section>

        <section className="portal-section">
          <h2>Оплата</h2>
          {data.payments.length > 0 && (
            <ul className="portal-payments">
              {data.payments.map((p, i) => (
                <li key={i}>
                  ✅ {fmtMoney(p.amount)} — СБП, {fmtTime(p.at)}
                </li>
              ))}
            </ul>
          )}
          {showPay ? (
            <form
              className="portal-inline-form"
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await post('pay', { amount: Number(payAmount) });
                if (ok) {
                  setShowPay(false);
                  setPayAmount('');
                }
              }}
            >
              <input
                type="number"
                min="1"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                placeholder="Сумма, ₽"
                autoFocus
              />
              <button className="btn-primary" type="submit" disabled={sending || !payAmount}>
                Оплатить
              </button>
              <button className="btn-secondary" type="button" onClick={() => setShowPay(false)}>
                Отмена
              </button>
            </form>
          ) : (
            <button
              className="btn-primary"
              onClick={() => setShowPay(true)}
              disabled={sending}
            >
              💳 Оплатить через СБП
            </button>
          )}
          <p className="portal-hint">Демо-оплата: менеджер получит уведомление.</p>
        </section>

        {error && <div className="login-error">{error}</div>}

        <footer className="portal-footer">
          Статус заявки: {STATUS_LABELS[data.lead.status] || data.lead.status}
        </footer>
      </div>

      {viewerDoc && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setViewerDoc(null);
          }}
        >
          <div
            className="modal"
            style={{
              maxWidth: 980,
              width: '94vw',
              height: '78vh',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <div className="panel-head">
              <div className="panel-title-wrap">
                <h2 className="panel-title">3D-вид</h2>
              </div>
              <button
                className="icon-btn"
                title="Закрыть"
                onClick={() => setViewerDoc(null)}
              >
                ✕
              </button>
            </div>
            <div style={{ flex: 1, minHeight: 0 }}>
              <BimViewer
                path={`/portal/${encodeURIComponent(token)}/files/${viewerDoc.id}?embed=1`}
                withAuth={false}
                format={/\.bimx$/i.test(viewerDoc.name) ? 'bimx' : 'glb'}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}