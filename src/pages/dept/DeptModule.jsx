import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { DEPARTMENTS } from '../../data/handoff.js';
import {
  leadsForDept,
  canUploadDocs,
  formatSize,
  DOC_ACCEPT,
  DOC_MAX_SIZE,
} from '../../data/leads.js';
import {
  fetchLeads,
  patchLead,
  fetchDocs,
  uploadDoc,
  deleteDoc,
  attachDocByPath,
  readFileAsDataUrl,
} from '../../api/leadsApi.js';
import { docFileUrl } from '../../api/client.js';
import Icon from '../../components/Icon.jsx';

function fmtDate(iso) {
  return new Date(iso).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const TARGET_STATUS_LABEL = {
  legal: 'У юриста',
  accounting: 'У бухгалтера',
  construction: 'Строительство',
};

export default function DeptModule({ deptId }) {
  const { user, company } = useAuth();
  const dept = DEPARTMENTS[deptId];
  const [leads, setLeads] = useState([]);
  const [docs, setDocs] = useState([]);
  const [docsLeadId, setDocsLeadId] = useState(null);
  const [docError, setDocError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [clickSeen, setClickSeen] = useState(false);
  const [filePath, setFilePath] = useState('');
  const fileRef = useRef(null);

  const reload = useCallback(() => {
    fetchLeads()
      .then((all) => setLeads(leadsForDept(all, deptId)))
      .catch(() => {});
  }, [deptId]);

  useEffect(() => {
    reload();
    setDocsLeadId(null);
    // менеджер может менять статусы — перечитываем очередь
    const timer = setInterval(reload, 4000);
    return () => clearInterval(timer);
  }, [deptId, company.id, reload]);

  const reloadDocs = useCallback(
    (leadId) => {
      if (!leadId) return;
      fetchDocs(leadId).then(setDocs).catch(() => setDocs([]));
    },
    []
  );

  if (!dept) return null;

  const returnToWork = async (lead) => {
    try {
      await patchLead(lead.id, { status: 'work' });
      await reload();
    } catch (e) {
      alert(e.message);
    }
  };
  const markDone = async (lead) => {
    try {
      await patchLead(lead.id, { status: 'done' });
      await reload();
    } catch (e) {
      alert(e.message);
    }
  };

  // документы прикрепляют юристы, бухгалтеры и директор
  const canDocs = canUploadDocs(user);
  const docsLead = leads.find((l) => l.id === docsLeadId) || null;

  const openDocs = (lead) => {
    setDocError('');
    setDocs([]);
    setClickSeen(false);
    setFilePath('');
    setDocsLeadId(lead.id);
    reloadDocs(lead.id);
  };

  const closeDocs = () => {
    setDocsLeadId(null);
    setDocError('');
  };

  const handleFile = async (file) => {
    if (!file || !docsLead) return;
    setDocError('');
    if (file.size > DOC_MAX_SIZE) {
      setDocError(`Файл больше ${formatSize(DOC_MAX_SIZE)} — выберите поменьше.`);
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      await uploadDoc(docsLead.id, {
        name: file.name,
        mime: file.type || '',
        size: file.size,
        dataUrl,
      });
      reloadDocs(docsLead.id);
      await reload();
    } catch (err) {
      setDocError(err.message);
    }
  };

  const upload = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    await handleFile(file);
  };

  const onDrop = async (e) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    await handleFile(file);
  };

  // вставка файла из буфера обмена (Ctrl+V)
  const onPaste = async (e) => {
    if (!docsLead) return;
    const items = e.clipboardData && e.clipboardData.files;
    if (items && items.length) {
      e.preventDefault();
      await handleFile(items[0]);
    }
  };

  // прикрепление по пути на диске — запасной способ без окна выбора файла
  const attachByPath = async () => {
    if (!docsLead || !filePath.trim()) return;
    setDocError('');
    try {
      await attachDocByPath(docsLead.id, filePath.trim());
      setFilePath('');
      reloadDocs(docsLead.id);
      await reload();
    } catch (err) {
      setDocError(err.message);
    }
  };

  const removeDoc = async (docId) => {
    if (!confirm('Удалить документ?')) return;
    try {
      await deleteDoc(docsLead.id, docId);
      reloadDocs(docsLead.id);
      await reload();
    } catch (e) {
      setDocError(e.message);
    }
  };

  // скачивание через API (файл под авторизацией) → временная ссылка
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
      setDocError(e.message);
    }
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">{dept.title} — заявки в работе</h1>
          <p className="subtitle">
            {dept.desc} Входящих: {leads.length}
          </p>
        </div>
      </div>

      <div className="table-card">
        <div className="table-head-bar">
          <span className="card-title">Очередь отдела</span>
          <span className="stage-badge stage-open">{leads.length} шт.</span>
        </div>

        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Заявка</th>
                <th>Контакт</th>
                <th>От менеджера</th>
                <th>Документы</th>
                <th>Действия</th>
              </tr>
            </thead>
            <tbody>
              {leads.length === 0 && (
                <tr>
                  <td className="empty-cell" colSpan={5}>
                    Нет пересланных заявок. Когда менеджер переведёт заявку в
                    статус «{TARGET_STATUS_LABEL[deptId] || dept.title}», она
                    появится здесь автоматически.
                  </td>
                </tr>
              )}
              {leads.map((lead) => (
                <tr key={lead.id}>
                  <td>
                    <div className="td-strong">{lead.title}</div>
                    {lead.object && <div className="td-small">{lead.object}</div>}
                    {lead.comment && <div className="td-small">{lead.comment}</div>}
                  </td>
                  <td className="td-muted">
                    {lead.client}
                    {lead.phone && <div className="td-small">{lead.phone}</div>}
                  </td>
                  <td className="td-muted">
                    {lead.ownerName}
                    <div className="td-small">{fmtDate(lead.updatedAt || lead.createdAt)}</div>
                  </td>
                  <td>
                    <button
                      className="btn-secondary"
                      onClick={() => openDocs(lead)}
                    >
                      <Icon name="file" />
                      {lead.docCount > 0
                        ? `${lead.docCount} файл(ов)`
                        : 'Нет файлов'}
                    </button>
                  </td>
                  <td className="td-actions">
                    <button
                      className="btn-secondary"
                      onClick={() => returnToWork(lead)}
                    >
                      Вернуть в работу
                    </button>
                    <button className="btn-primary" onClick={() => markDone(lead)}>
                      Готово
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {docsLead && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeDocs();
          }}
        >
          <div className="modal" onPaste={onPaste}>
            <h2 className="modal-title">Документы: {docsLead.title}</h2>
            <p className="doc-subtitle">
              {docsLead.client} · {docsLead.object || 'без адреса'}
            </p>

            {canDocs ? (
              <div
                className={`upload-row dropzone${dragOver ? ' drag-over' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={onDrop}
              >
                <label className="btn-primary upload-btn">
                  <Icon name="upload" />
                  Прикрепить файл
                  <input
                    ref={fileRef}
                    type="file"
                    accept={DOC_ACCEPT}
                    onClick={() => setClickSeen(true)}
                    onChange={upload}
                    className="file-input-overlay"
                  />
                </label>
                <span className="doc-hint">
                  {clickSeen
                    ? 'Клик получен ✓. Если окно выбора не открылось — перетащите файл в рамку или нажмите Ctrl+V.'
                    : `PDF, Excel, Word — до ${formatSize(DOC_MAX_SIZE)}. Или перетащите файл в это поле.`}
                </span>
              </div>
            ) : (
              <p className="doc-hint">
                Прикреплять документы могут юристы и бухгалтеры.
              </p>
            )}

            {canDocs && (
              <div className="upload-fallback">
                <div className="upload-fallback-title">
                  Прикрепить по пути к файлу (работает всегда)
                </div>
                <div className="upload-path-row">
                  <input
                    className="input upload-path-input"
                    placeholder="C:\Users\...\документ.pdf"
                    value={filePath}
                    onChange={(e) => setFilePath(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') attachByPath();
                    }}
                  />
                  <button
                    className="btn-secondary"
                    onClick={attachByPath}
                    disabled={!filePath.trim()}
                  >
                    Прикрепить
                  </button>
                </div>
                <div className="doc-hint">
                  Как получить путь: в проводнике Windows удерживайте Shift и
                  щёлкните файлом правой кнопкой → «Копировать как путь», затем
                  вставьте сюда (Ctrl+V). Также работает перетаскивание файла в
                  рамку выше и Ctrl+V после Ctrl+C файла.
                </div>
              </div>
            )}

            {docError && <div className="login-error">{docError}</div>}

            <div className="doc-list">
              {docs.length === 0 && (
                <div className="doc-empty">Файлы пока не прикреплены.</div>
              )}
              {docs.map((doc) => (
                <div className="doc-row" key={doc.id}>
                  <div className="doc-info">
                    <div className="doc-name">{doc.name}</div>
                    <div className="doc-meta">
                      {formatSize(doc.size)} · {doc.uploadedBy},{' '}
                      {fmtDate(doc.createdAt)}
                    </div>
                  </div>
                  <div className="doc-actions">
                    <button
                      className="icon-btn"
                      title="Скачать"
                      onClick={() => download(doc)}
                    >
                      <Icon name="download" />
                    </button>
                    {canDocs && (
                      <button
                        className="icon-btn danger"
                        title="Удалить документ"
                        onClick={() => removeDoc(doc.id)}
                      >
                        <Icon name="trash" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={closeDocs}
              >
                Закрыть
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}