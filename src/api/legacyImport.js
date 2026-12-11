// одноразовый перенос старых данных из localStorage на сервер.
// Срабатывает один раз; если сервер был выключен — повторим при следующем запуске.
import { api } from './client.js';

const FLAG = 'stroycrm:imported-api';

export async function importLegacyOnce() {
  if (localStorage.getItem(FLAG)) return;
  const companiesRaw = localStorage.getItem('stroycrm:companies');
  const usersRaw = localStorage.getItem('stroycrm:users');
  if (!companiesRaw || !usersRaw) {
    localStorage.setItem(FLAG, '1');
    return;
  }
  try {
    const companies = JSON.parse(companiesRaw);
    const users = JSON.parse(usersRaw);
    const leads = JSON.parse(localStorage.getItem('stroycrm:leads') || '[]');
    const payload = companies.map((c) => ({
      name: c.name,
      modules: c.modules || [],
      users: users
        .filter((u) => u.companyId === c.id)
        .map((u) => ({ name: u.name, username: u.username, password: u.password, role: u.role })),
      leads: leads
        .filter((l) => l.companyId === c.id)
        .map((l) => ({
          title: l.title,
          client: l.client || '',
          phone: l.phone || '',
          object: l.object || '',
          comment: l.comment || '',
          status: l.status,
          ownerUsername: l.ownerUsername,
          createdAt: l.createdAt,
          documents: (l.documents || []).map((d) => ({
            name: d.name,
            mime: '',
            size: d.size,
            dataUrl: d.dataUrl,
            uploadedBy: d.uploadedBy,
          })),
        })),
    }));
    await api('/import/local', { method: 'POST', body: { companies: payload } });
    localStorage.setItem(FLAG, '1');
  } catch {
    /* сервер ещё не отвечает — повторим в следующий раз */
  }
}