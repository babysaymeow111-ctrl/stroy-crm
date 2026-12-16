import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

// Выбор заявки, к которой привязывается смета, объект или закупка.
// value — id заявки или null/'' (без привязки).
export default function LeadSelect({ value, onChange }) {
  const [leads, setLeads] = useState([]);

  useEffect(() => {
    let alive = true;
    api('/leads')
      .then((rows) => {
        if (alive) setLeads(rows);
      })
      .catch(() => {
        if (alive) setLeads([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <label className="field">
      <span>Заявка</span>
      <select
        value={value || ''}
        onChange={(e) => onChange(e.target.value || null)}
      >
        <option value="">— без заявки —</option>
        {leads.map((l) => (
          <option key={l.id} value={l.id}>
            {l.title}
          </option>
        ))}
      </select>
    </label>
  );
}