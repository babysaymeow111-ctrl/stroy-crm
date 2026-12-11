import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchNotifications,
  markNotificationsRead,
} from '../api/leadsApi.js';
import { useNavigate } from 'react-router-dom';

function fmtAgo(iso) {
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.round(diff / 60000);
  if (min < 1) return 'только что';
  if (min < 60) return `${min} мин назад`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} ч назад`;
  return new Date(iso).toLocaleDateString('ru-RU');
}

// Колокольчик уведомлений в шапке: события по заявкам (этап 1 роадмапа).
export default function NotificationsBell() {
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);
  const navigate = useNavigate();

  const reload = useCallback(() => {
    fetchNotifications().then(setItems).catch(() => {});
  }, []);

  useEffect(() => {
    reload();
    const timer = setInterval(reload, 15000);
    return () => clearInterval(timer);
  }, [reload]);

  // закрыть по клику вне panels
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const unread = items.filter((n) => !n.read).length;

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next && unread > 0) {
      try {
        await markNotificationsRead();
        setItems((arr) => arr.map((n) => ({ ...n, read: true })));
      } catch {
        // тихо: счётчик обновится при следующем опросе
      }
    }
  };

  return (
    <div className="notif-bell" ref={boxRef}>
      <button
        className="icon-btn notif-btn"
        onClick={toggle}
        title="Уведомления"
        aria-label={unread ? `Уведомления, непрочитанных: ${unread}` : 'Уведомления'}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.7 21a2 2 0 0 1-3.4 0" />
        </svg>
        {unread > 0 && <span className="notif-badge">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="notif-dropdown" role="menu">
          <div className="notif-head">Уведомления</div>
          {items.length === 0 && (
            <div className="notif-empty">Событий пока нет.</div>
          )}
          {items.map((n) => (
            <div
              key={n.id}
              className={'notif-item' + (n.read ? '' : ' unread')}
              onClick={() => {
                setOpen(false);
                if (n.leadId) navigate('/module/sales');
              }}
            >
              <div className="notif-text">{n.text}</div>
              <div className="notif-time">{fmtAgo(n.createdAt)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}