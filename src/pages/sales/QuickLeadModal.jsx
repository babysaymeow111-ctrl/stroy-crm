import { useState } from 'react';
import { quickDraft } from '../../api/leadsApi.js';
import Icon from '../../components/Icon.jsx';

// Быстрый ввод (роадмап 2.0): вставьте текст письма или заметку
// пропущенного звонка — система распознает клиента, телефон, объект.
export default function QuickLeadModal({ onSubmit, onCancel }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const parse = async () => {
    setBusy(true);
    setError('');
    try {
      const draft = await quickDraft(text);
      onSubmit(draft);
    } catch (e) {
      setError(e.message || 'Не удалось распознать текст');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="modal">
        <h2 className="modal-title">
          <Icon name="file" /> Быстрый ввод — письмо или пропущенный звонок
        </h2>
        <p className="settings-hint">
          Вставьте текст письма или заметку со звонка. Система распознает
          тему, клиента, телефон и адрес объекта — проверьте и подтвердите.
        </p>
        <textarea
          className="quick-textarea"
          rows="7"
          placeholder={'Тема: забор из профнастила\nКлиент: ООО Ромашка\nТелефон: +7 900 123-45-67\nОбъект: г. Тверь, ул. Лесная, 5'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoFocus
        />
        {error && <p className="login-error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn-secondary" onClick={onCancel}>
            Отмена
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={parse}
            disabled={busy || !text.trim()}
          >
            {busy ? 'Распознаю…' : 'Распознать и продолжить'}
          </button>
        </div>
      </div>
    </div>
  );
}