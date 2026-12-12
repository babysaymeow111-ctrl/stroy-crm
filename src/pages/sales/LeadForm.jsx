import { useState } from 'react';

export default function LeadForm({ onSubmit, onCancel, initial, newTitle }) {
  const [form, setForm] = useState({
    title: '',
    client: '',
    phone: '',
    object: '',
    comment: '',
    ...(initial || {}),
  });

  const set = (field) => (e) =>
    setForm((f) => ({ ...f, [field]: e.target.value }));

  const submit = (e) => {
    e.preventDefault();
    if (!form.title.trim() || !form.client.trim()) return;
    onSubmit({ ...form });
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <form className="modal" onSubmit={submit}>
        <h2 className="modal-title">
          {newTitle || (initial ? 'Редактирование заявки' : 'Новая заявка')}
        </h2>

        <div className="field">
          <label htmlFor="lead-title">Тема заявки *</label>
          <input
            id="lead-title"
            value={form.title}
            onChange={set('title')}
            placeholder="Например: забор, участок 12"
            autoFocus
          />
        </div>
        <div className="field">
          <label htmlFor="lead-client">Клиент *</label>
          <input
            id="lead-client"
            value={form.client}
            onChange={set('client')}
            placeholder="ФИО или компания"
          />
        </div>
        <div className="field">
          <label htmlFor="lead-phone">Телефон</label>
          <input
            id="lead-phone"
            value={form.phone}
            onChange={set('phone')}
            placeholder="+7 ..."
          />
        </div>
        <div className="field">
          <label htmlFor="lead-object">Объект / адрес</label>
          <input
            id="lead-object"
            value={form.object}
            onChange={set('object')}
            placeholder="Адрес объекта"
          />
        </div>
        <div className="field">
          <label htmlFor="lead-deadline">Срок (SLA)</label>
          <input
            id="lead-deadline"
            type="date"
            value={form.deadline || ''}
            onChange={set('deadline')}
          />
        </div>
        <div className="field">
          <label htmlFor="lead-comment">Комментарий</label>
          <textarea
            id="lead-comment"
            value={form.comment}
            onChange={set('comment')}
            rows="3"
          />
        </div>

        <div className="modal-actions">
          <button type="button" className="btn-secondary" onClick={onCancel}>
            Отмена
          </button>
          <button type="submit" className="btn-primary">
            Сохранить
          </button>
        </div>
      </form>
    </div>
  );
}