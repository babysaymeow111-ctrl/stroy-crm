import { useState } from 'react';

export default function LeadForm({ onSubmit, onCancel }) {
  const [form, setForm] = useState({
    title: '',
    client: '',
    phone: '',
    object: '',
    comment: '',
  });

  const set = (field) => (e) =>
    setForm((f) => ({ ...f, [field]: e.target.value }));

  const submit = (e) => {
    e.preventDefault();
    if (!form.title.trim() || !form.client.trim()) return;
    onSubmit({ ...form });
  };

  return (
    <form className="lead-form" onSubmit={submit}>
      <h2>Новая заявка</h2>
      <div className="form-grid">
        <label className="field">
          <span>Тема заявки *</span>
          <input value={form.title} onChange={set('title')} placeholder="Например: забор, участок 12" />
        </label>
        <label className="field">
          <span>Клиент *</span>
          <input value={form.client} onChange={set('client')} placeholder="ФИО или компания" />
        </label>
        <label className="field">
          <span>Телефон</span>
          <input value={form.phone} onChange={set('phone')} placeholder="+7 ..." />
        </label>
        <label className="field">
          <span>Объект / адрес</span>
          <input value={form.object} onChange={set('object')} placeholder="Адрес объекта" />
        </label>
        <label className="field field-wide">
          <span>Комментарий</span>
          <textarea value={form.comment} onChange={set('comment')} rows="3" />
        </label>
      </div>
      <div className="form-actions">
        <button type="submit" className="btn btn-primary">Сохранить</button>
        <button type="button" className="btn" onClick={onCancel}>Отмена</button>
      </div>
    </form>
  );
}