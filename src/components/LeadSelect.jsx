import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

// Выбор заявки, к которой привязывается смета, объект или закупка.
// value — id заявки или null/'' (без привязки).
// onChange(id, lead) — lead это выбранная заявка целиком (или null при снятии),
// чтобы формы могли сами подтянуть объект/заказчика из заявки.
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

  const pick = (id) => {
    const lead = id ? leads.find((l) => l.id === id) || null : null;
    onChange(id || null, lead);
  };

  return (
    <label className="field">
      <span>Заявка</span>
      <select
        value={value || ''}
        onChange={(e) => pick(e.target.value)}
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