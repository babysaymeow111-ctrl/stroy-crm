import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchDocs,
  fetchHistory,
  fetchComments,
  addComment,
  uploadDoc,
  deleteDoc,
  setDocVisible,
  readFileAsDataUrl,
  docPack,
} from '../api/leadsApi.js';
import { docFileUrl, photoFileUrl, api } from '../api/client.js';
import { TEMPLATES, downloadTemplate } from './docTemplates.js';
import { formatSize, DOC_ACCEPT, maxDocSizeFor } from '../data/leads.js';
import { canPerm } from '../data/store.js';
import BimViewer from './BimViewer.jsx';
import { statusInfo } from '../pages/sales/leadStatus.jsx';
import Icon from './Icon.jsx';

function fmtDate(iso) {
  return new Date(iso).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// человекочитаемые названия событий в истории
const ACTION_LABEL = {
  'lead.created': 'Заявка создана',
  'lead.updated': 'Заявка изменена',
  'lead.deleted': 'Заявка удалена',
  'lead.reassigned': 'Заявка передана',
  'document.uploaded': 'Прикреплён файл',
  'document.removed': 'Удалён файл',
  'lead.comment': 'Комментарий',
  'docpack.generated': 'Автопакет документов',
  'rule.triggered': 'Сработало правило',
  'rule.assign': 'Правило назначило ответственного',
  'photo.uploaded': 'Загружен фотоотчёт',
  'photo.removed': 'Удалён фотоотчёт',
  'stage.added': 'Добавлен этап',
  'stage.done': 'Этап выполнен',
  'stage.removed': 'Удалён этап',
  'password.changed': 'Сменён пароль',
  'employee.added': 'Добавлен сотрудник',
  'employee.removed': 'Удалён сотрудник',
};

// статусы привязанных записей человекочитаемо
const RELATED_STATUS_LABEL = {
  draft: 'Черновик',
  sent: 'Отправлена',
  approved: 'Согласована',
  rejected: 'Отклонена',
  needed: 'Требуется',
  ordered: 'Заказано',
  delivered: 'Поставлено',
  planned: 'Планируется',
  active: 'В работе',
  done: 'Сдан',
};

// секция «Привязанные записи»: сметы, объекты, закупки и поставки,
// привязанные к заявке (механизм подкрепления заявок)
function RelatedSection({ leadId }) {
  const [related, setRelated] = useState(null);

  useEffect(() => {
    if (!leadId) return;
    let alive = true;
    api(`/leads/${encodeURIComponent(leadId)}/related`)
      .then((r) => {
        if (alive) setRelated(r);
      })
      .catch(() => {
        if (alive) setRelated({ estimates: [], purchases: [], objects: [] });
      });
    return () => {
      alive = false;
    };
  }, [leadId]);

  if (!related) return null;
  const groups = [
    { title: 'Сметы', rows: related.estimates || [] },
    { title: 'Объекты', rows: related.objects || [] },
    { title: 'Закупки и поставки', rows: related.purchases || [] },
  ].filter((g) => g.rows.length);

  if (!groups.length) {
    return (
      <p style={{ fontSize: 13, color: 'var(--ink-muted)', margin: 0 }}>
        К заявке пока ничего не привязано. Привязать можно в форме сметы,
        объекта или закупки — выберите эту заявку в поле «Заявка».
      </p>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {groups.map((g) => (
        <div key={g.title}>
          <div
            style={{
              fontSize: 12,
              fontWeight: 600,
              color: 'var(--ink-muted)',
              marginBottom: 4,
            }}
          >
            {g.title}
          </div>
          {g.rows.map((r) => (
            <div key={r.id} className="history-item" style={{ marginBottom: 6 }}>
              <div style={{ fontSize: 13 }}>{r.title || r.name}</div>
              <div style={{ fontSize: 12, color: 'var(--ink-faint)' }}>
                {RELATED_STATUS_LABEL[r.status] || r.status}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

// секция клиентского портала: ссылка + чат с клиентом (роадмап 2.0)
function PortalSection({ leadId }) {
  const [link, setLink] = useState(null);
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setLink(null);
    setMsgs([]);
    setText('');
    setError('');
  }, [leadId]);

  const loadMsgs = useCallback(() => {
    api(`/leads/${encodeURIComponent(leadId)}/portal/messages`)
      .then(setMsgs)
      .catch(() => {});
  }, [leadId]);

  const openPortal = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api(`/leads/${encodeURIComponent(leadId)}/portal`, {
        method: 'POST',
      });
      setLink(window.location.origin + '/portal/' + r.token);
      loadMsgs();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const send = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try {
      await api(`/leads/${encodeURIComponent(leadId)}/portal/messages`, {
        method: 'POST',
        body: { text: text.trim() },
      });
      setText('');
      loadMsgs();
    } catch (e2) {
      setError(e2.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="portal-section-inner">
      {error && <div className="login-error">{error}</div>}
      {!link ? (
        <button className="btn-secondary" disabled={busy} onClick={openPortal}>
          {busy ? 'Открываю…' : 'Открыть портал клиента'}
        </button>
      ) : (
        <>
          <div className="portal-link-row">
            <input
              className="portal-link-input"
              readOnly
              value={link}
              onFocus={(e) => e.target.select()}
            />
            <button
              className="btn-secondary"
              onClick={() => {
                navigator.clipboard
                  ?.writeText(link)
                  .then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  })
                  .catch(() => {});
              }}
            >
              {copied ? '✓' : 'Копировать'}
            </button>
          </div>
          <div className="portal-mgr-chat">
            {msgs.length === 0 && (
              <p className="settings-hint">Сообщений от клиента пока нет.</p>
            )}
            {msgs.map((m) => (
              <div
                key={m.id}
                className={'portal-msg' + (m.fromMe ? ' mine' : '')}
              >
                <div className="portal-msg-text">{m.text}</div>
                <div className="portal-msg-time">{fmtDate(m.createdAt)}</div>
              </div>
            ))}
          </div>
          <form className="portal-chat-form" onSubmit={send}>
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Ответ клиенту…"
              maxLength={2000}
            />
            <button className="btn-primary" type="submit" disabled={busy || !text.trim()}>
              Ответить
            </button>
          </form>
        </>
      )}
    </div>
  );
}

// секция фотоотчётов с объекта (роадмап 2.0)
function PhotoSection({ leadId }) {
  const [photos, setPhotos] = useState([]);
  const [urls, setUrls] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const camRef = useRef(null);

  const load = useCallback(() => {
    api(`/leads/${encodeURIComponent(leadId)}/photos`)
      .then(async (list) => {
        setPhotos(list);
        for (const p of list) {
          if (!urls[p.id]) {
            photoFileUrl(p.id).then((u) => setUrls((m) => ({ ...m, [p.id]: u }))).catch(() => {});
          }
        }
      })
      .catch(() => setPhotos([]));
  }, [leadId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setPhotos([]);
    setUrls({});
    setError('');
    if (leadId) load();
  }, [leadId, load]);

  const onFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    if (file.size > 5 * 1024 * 1024) {
      setError('Фото больше 5 МБ — выберите поменьше.');
      return;
    }
    const caption = window.prompt('Подпись к фото (необязательно):') || '';
    setBusy(true);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      await api(`/leads/${encodeURIComponent(leadId)}/photos`, {
        method: 'POST',
        body: { caption, name: file.name, dataUrl },
      });
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (p) => {
    try {
      await api(`/photos/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="portal-section-inner">
      {error && <div className="login-error">{error}</div>}
      {photos.length === 0 && (
        <p className="settings-hint">Фотоотчётов пока нет.</p>
      )}
      {photos.length > 0 && (
        <div className="photo-grid">
          {photos.map((p) => (
            <div key={p.id} className="photo-item" title={p.caption || `${p.author}, ${fmtDate(p.createdAt)}`}>
              {urls[p.id] ? (
                <img src={urls[p.id]} alt={p.caption || 'фотоотчёт'} loading="lazy" />
              ) : (
                <div className="photo-placeholder">…</div>
              )}
              <div className="photo-item-meta">
                <span>{p.caption || p.author}</span>
                <button
                  className="icon-btn danger"
                  title="Удалить фото"
                  onClick={() => remove(p)}
                >
                  <Icon name="trash" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <input
        ref={camRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        style={{ display: 'none' }}
        onChange={onFile}
      />
      <button className="btn-secondary" disabled={busy} onClick={() => camRef.current?.click()}>
        {busy ? 'Загружаю…' : '📷 Добавить фото с объекта'}
      </button>
    </div>
  );
}

// секция календаря этапов заявки (роадмап 2.0)
function StagesSection({ leadId }) {
  const [stages, setStages] = useState([]);
  const [name, setName] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api(`/leads/${encodeURIComponent(leadId)}/stages`)
      .then(setStages)
      .catch(() => setStages([]));
  }, [leadId]);

  useEffect(() => {
    setStages([]);
    setName('');
    setDueDate('');
    setError('');
    if (leadId) load();
  }, [leadId, load]);

  const today = new Date().toISOString().slice(0, 10);

  const add = async (e) => {
    e.preventDefault();
    if (!name.trim() || !dueDate) return;
    setBusy(true);
    setError('');
    try {
      await api(`/leads/${encodeURIComponent(leadId)}/stages`, {
        method: 'POST',
        body: { name: name.trim(), dueDate },
      });
      setName('');
      setDueDate('');
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const patch = async (s, body) => {
    try {
      await api(`/stages/${encodeURIComponent(s.id)}`, { method: 'PATCH', body });
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const remove = async (s) => {
    try {
      await api(`/stages/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="portal-section-inner">
      {error && <div className="login-error">{error}</div>}
      {stages.length > 0 && (
        <ul className="stage-list">
          {stages.map((s) => {
            const overdue = !s.done && s.dueDate < today;
            return (
              <li
                key={s.id}
                className={'stage-item' + (s.done ? ' done' : '') + (overdue ? ' overdue' : '')}
              >
                <label className="stage-check">
                  <input
                    type="checkbox"
                    checked={s.done}
                    onChange={(e) => patch(s, { done: e.target.checked })}
                  />
                  <span className="stage-name">{s.name}</span>
                </label>
                <span className="stage-date">
                  {s.dueDate.split('-').reverse().join('.')}
                  {overdue && ' ⚠'}
                </span>
                <button
                  className="icon-btn danger"
                  title="Удалить этап"
                  onClick={() => remove(s)}
                >
                  <Icon name="trash" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <form className="stage-form" onSubmit={add}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Этап (например, «Замер»)"
          maxLength={200}
        />
        <input
          type="date"
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          aria-label="Срок этапа"
        />
        <button className="btn-primary" type="submit" disabled={busy || !name.trim() || !dueDate}>
          Добавить
        </button>
      </form>
      <p className="settings-hint">
        О сроках этапов владелец заявки получит уведомление — один раз в день.
      </p>
    </div>
  );
}

// Правая панель: подробности заявки, документы и история вместо модальных окон.
export default function LeadPanel({
  lead,
  canUpload = false,
  currentUser,
  onDocsChanged,
  onReassign = null,
  onClose,
}) {
  const [docs, setDocs] = useState([]);
  const [history, setHistory] = useState([]);
  const [comments, setComments] = useState([]);
  const [commentText, setCommentText] = useState('');
  const [error, setError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [packBusy, setPackBusy] = useState(false);
  const [viewerDoc, setViewerDoc] = useState(null);
  const fileRef = useRef(null);

  const leadId = lead ? lead.id : null;

  // директор видит список сотрудников с разрешением «Заявки» для переноса
  const isDirectorUser = canPerm(currentUser, 'director');
  const [reassignTargets, setReassignTargets] = useState([]);
  useEffect(() => {
    if (!isDirectorUser) return;
    api('/employees')
      .then(setReassignTargets)
      .catch(() => setReassignTargets([]));
  }, [isDirectorUser]);

  const reloadAll = useCallback(() => {
    if (!leadId) return;
    fetchDocs(leadId).then(setDocs).catch(() => setDocs([]));
    fetchHistory(leadId)
      .then(setHistory)
      .catch(() => setHistory([]));
    fetchComments(leadId).then(setComments).catch(() => setComments([]));
  }, [leadId]);

  useEffect(() => {
    setError('');
    setDocs([]);
    setHistory([]);
    setComments([]);
    setCommentText('');
    if (leadId) reloadAll();
  }, [leadId, reloadAll]);

  const sendComment = async () => {
    const text = commentText.trim();
    if (!text) return;
    setError('');
    try {
      await addComment(lead.id, text);
      setCommentText('');
      reloadAll();
    } catch (e) {
      setError(e.message);
    }
  };

  if (!lead) {
    return (
      <aside className="lead-panel lead-panel-empty" aria-label="Подробности заявки">
        <div className="panel-empty-icon">👆</div>
        <p>
          Выберите заявку в списке — здесь появятся её подробности, документы
          и история.
        </p>
      </aside>
    );
  }

  const handleFile = async (file) => {
    if (!file) return;
    setError('');
    const lim = maxDocSizeFor(file.name);
    if (file.size > lim) {
      setError(`Файл больше ${formatSize(lim)} — выберите поменьше.`);
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      await uploadDoc(lead.id, {
        name: file.name,
        mime: file.type || '',
        size: file.size,
        dataUrl,
      });
      reloadAll();
      if (onDocsChanged) onDocsChanged();
    } catch (err) {
      setError(err.message);
    }
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    handleFile(file);
  };

  const download = async (doc) => {
    try {
      const url = await docFileUrl(doc.id);
      const a = document.createElement('a');
      a.href = url;
      a.download = doc.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      setError(e.message);
    }
  };

  const remove = async (docId) => {
    if (!confirm('Удалить документ?')) return;
    try {
      await deleteDoc(lead.id, docId);
      reloadAll();
      if (onDocsChanged) onDocsChanged();
    } catch (e) {
      setError(e.message);
    }
  };

  const canDeleteDoc = (doc) =>
    currentUser &&
    (canPerm(currentUser, 'documents') || doc.uploadedBy === currentUser.name);

  const status = statusInfo(lead.status);

  return (
    <aside className="lead-panel lead-panel-has" aria-label="Подробности заявки">
      <div className="panel-head">
        <div className="panel-title-wrap">
          <h2 className="panel-title">{lead.title}</h2>
          <span className="stage-badge stage-open">{status.label}</span>
        </div>
        <button
          className="icon-btn"
          title="Закрыть панель"
          aria-label="Закрыть панель"
          onClick={onClose}
        >
          ✕
        </button>
      </div>

      <div className="panel-body">
        <section className="panel-section">
          <h3>Подробности</h3>
          <dl className="panel-details">
            <div>
              <dt>Продавец</dt>
              <dd>
                {isDirectorUser && onReassign && reassignTargets.length > 0 ? (
                  <select
                    className="status-select"
                    value={lead.ownerUsername}
                    onChange={(e) => onReassign(lead.id, e.target.value)}
                    aria-label="Ответственный продавец"
                    title="Передать заявку другому сотруднику"
                  >
                    {reassignTargets
                      .filter((s) => (s.perms || []).includes('manage_leads'))
                      .map((s) => (
                        <option key={s.username} value={s.username}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                ) : (
                  lead.ownerName
                )}
              </dd>
            </div>
            <div>
              <dt>Клиент</dt>
              <dd>{lead.client || '—'}</dd>
            </div>
            <div>
              <dt>Телефон</dt>
              <dd>{lead.phone || '—'}</dd>
            </div>
            <div>
              <dt>Объект</dt>
              <dd>{lead.object || '—'}</dd>
            </div>
            <div>
              <dt>Комментарий</dt>
              <dd>{lead.comment || '—'}</dd>
            </div>
            {lead.deadline && (
              <div>
                <dt>Срок (SLA)</dt>
                <dd
                  className={
                    lead.deadline < new Date().toISOString().slice(0, 10) &&
                    !['done', 'lost'].includes(lead.status)
                      ? 'td-overdue'
                      : undefined
                  }
                >
                  {lead.deadline.split('-').reverse().join('.')}
                  {lead.deadline < new Date().toISOString().slice(0, 10) &&
                  !['done', 'lost'].includes(lead.status)
                    ? ' (просрочен)'
                    : ''}
                </dd>
              </div>
            )}
            <div>
              <dt>Создана</dt>
              <dd>{fmtDate(lead.createdAt)}</dd>
            </div>
            <div>
              <dt>Обновлена</dt>
              <dd>{fmtDate(lead.updatedAt)}</dd>
            </div>
          </dl>
        </section>

        <section className="panel-section">
          <h3>Привязанные записи</h3>
          <RelatedSection leadId={lead.id} />
        </section>

        <section className="panel-section">
          <h3>Клиентский портал</h3>
          <PortalSection leadId={lead.id} />
        </section>

        <section className="panel-section">
          <h3>Фотоотчёты с объекта</h3>
          <PhotoSection leadId={lead.id} />
        </section>

        <section className="panel-section">
          <h3>Календарь этапов</h3>
          <StagesSection leadId={lead.id} />
        </section>

        <section className="panel-section">
          <h3>Документы</h3>
          <div className="tpl-row">
            {TEMPLATES.map((t) => (
              <button
                key={t.id}
                className="btn-secondary"
                title={`Создать «${t.label}» с данными заявки`}
                onClick={() => downloadTemplate(t, lead)}
              >
                📄 {t.label}
              </button>
            ))}
          </div>
          {error && <div className="login-error">{error}</div>}
          {canUpload && (
            <div className="tpl-row">
              <button
                className="btn-primary"
                disabled={packBusy}
                title="Договор, смета, счёт и акт с данными заявки — одним нажатием"
                onClick={async () => {
                  setPackBusy(true);
                  setError('');
                  try {
                    const r = await docPack(lead.id);
                    reloadAll();
                    onDocsChanged && onDocsChanged();
                    if (r.created === 0) {
                      setError('Все документы пакета уже есть по этой заявке');
                    }
                  } catch (e) {
                    setError(e.message);
                  } finally {
                    setPackBusy(false);
                  }
                }}
              >
                {packBusy ? 'Формирую…' : 'Автопакет документов'}
              </button>
            </div>
          )}
          {canUpload && (
            <div
              className={'upload-row dropzone' + (dragOver ? ' drag-over' : '')}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
            >
              <input
                ref={fileRef}
                type="file"
                style={{ display: 'none' }}
                accept={DOC_ACCEPT}
                onChange={(e) => {
                  const f = e.target.files && e.target.files[0];
                  e.target.value = '';
                  handleFile(f);
                }}
              />
              <button
                className="btn-primary"
                onClick={() => fileRef.current && fileRef.current.click()}
              >
                Прикрепить файл
              </button>
              <span className="doc-hint">
                PDF, Excel, Word, BIMx, GLB, DAE, ZIP — до 2 МБ (BIMx, GLB, DAE, ZIP — до 150 МБ).
                DAE и ZIP (dae + папка textures) автоматически конвертируются в GLB для 3D-вида;
                GLB скачиванием не отдаётся — только просмотр.
              </span>
            </div>
          )}
          <div className="doc-list">
            {docs.length === 0 && (
              <div className="doc-empty">Файлов пока нет.</div>
            )}
            {docs.map((doc) => (
              <div className="doc-row" key={doc.id}>
                <div className="doc-info">
                  <div className="doc-name">{doc.name}</div>
                  <div className="doc-meta">
                    {formatSize(doc.size)} · {doc.uploadedBy}, {fmtDate(doc.createdAt)}
                  </div>
                </div>
                <div className="doc-actions">
                  {/\.(glb|bimx)$/i.test(doc.name) && (
                    <button
                      className="icon-btn"
                      title="3D-прогулка по объекту"
                      onClick={() => setViewerDoc(doc)}
                    >
                      <Icon name="cube" />
                    </button>
                  )}
                  {/\.pdf$/i.test(doc.name) && (
                    <button
                      className="icon-btn"
                      title="Открыть схему"
                      onClick={async () => {
                        try {
                          const u = await docFileUrl(doc.id);
                          window.open(u, '_blank');
                        } catch (e) {
                          setError(e.message);
                        }
                      }}
                    >
                      <Icon name="file" />
                    </button>
                  )}
                  {canDeleteDoc(doc) && (
                    <button
                      className="icon-btn"
                      title={
                        doc.clientVisible
                          ? 'Скрыть от клиента на портале'
                          : 'Показать клиенту на портале'
                      }
                      onClick={async () => {
                        try {
                          await setDocVisible(lead.id, doc.id, !doc.clientVisible);
                          reloadAll();
                          if (onDocsChanged) onDocsChanged();
                        } catch (e) {
                          setError(e.message);
                        }
                      }}
                    >
                      <Icon name={doc.clientVisible ? 'eye' : 'eye-off'} />
                    </button>
                  )}
                  {!/\.glb$/i.test(doc.name) && (
                    <button
                      className="icon-btn"
                      title="Скачать"
                      onClick={() => download(doc)}
                    >
                      <Icon name="download" />
                    </button>
                  )}
                  {canUpload && canDeleteDoc(doc) && (
                    <button
                      className="icon-btn danger"
                      title="Удалить документ"
                      onClick={() => remove(doc.id)}
                    >
                      <Icon name="trash" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="panel-section">
          <h3>Обсуждение</h3>
          <div className="comment-list">
            {comments.length === 0 && (
              <div className="doc-empty">Сообщений пока нет — начните обсуждение.</div>
            )}
            {comments.map((c) => (
              <div className="comment-item" key={c.id}>
                <div className="comment-text">{c.text}</div>
                <div className="history-meta">
                  {c.userName} · {fmtDate(c.createdAt)}
                </div>
              </div>
            ))}
          </div>
          <div className="comment-form">
            <textarea
              className="comment-input"
              rows={2}
              placeholder="Написать сообщение отделу…"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) sendComment();
              }}
            />
            <button
              className="btn-primary"
              disabled={!commentText.trim()}
              onClick={sendComment}
            >
              Отправить
            </button>
          </div>
        </section>

        <section className="panel-section">
          <h3>История</h3>
          <div className="history-list">
            {history.length === 0 && (
              <div className="doc-empty">Событий пока нет.</div>
            )}
            {history.map((h) => (
              <div className="history-item" key={h.id}>
                <div className="history-action">
                  {ACTION_LABEL[h.action] || h.action}
                  {h.details ? `: ${h.details}` : ''}
                </div>
                <div className="history-meta">
                  {h.userName} · {fmtDate(h.createdAt)}
                </div>
              </div>
            ))}
          </div>
        </section>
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
                path={`/documents/${viewerDoc.id}/file?embed=1`}
                format={/\.bimx$/i.test(viewerDoc.name) ? 'bimx' : 'glb'}
              />
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}