// Пересылка заявок между продажами и отделами.
// Пока нет сервера — общее хранилище в localStorage этого же браузера.

export const DEPARTMENTS = {
  legal: {
    id: 'legal',
    title: 'Юристы',
    icon: '⚖️',
    desc: 'Договоры, претензии, разрешения на строительство.',
  },
  accounting: {
    id: 'accounting',
    title: 'Бухгалтерия',
    icon: '💰',
    desc: 'Счета, платежи, бюджеты проектов.',
  },
  construction: {
    id: 'construction',
    title: 'Строители',
    icon: '🏗️',
    desc: 'Объекты, графики работ, задачи.',
  },
};

// статус заявки → отдел, в который она пересылается
export const STATUS_DEPT = {
  legal: 'legal',
  accounting: 'accounting',
  construction: 'construction',
};

export const deptKey = (deptId) => `stroycrm:dept:${deptId}`;
export const managerKey = (username) => `stroycrm:sales:${username}`;

export function readJson(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key) || JSON.stringify(fallback));
  } catch {
    return fallback;
  }
}

export function writeJson(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

// отправить заявку в отдел (создать или обновить запись)
export function forwardToDept(lead, owner, deptId) {
  const list = readJson(deptKey(deptId), []);
  const entry = {
    leadId: lead.id,
    ownerUsername: owner.username,
    ownerName: owner.name,
    title: lead.title,
    client: lead.client,
    phone: lead.phone,
    object: lead.object,
    comment: lead.comment,
    forwardedAt: new Date().toISOString(),
  };
  const idx = list.findIndex((e) => e.leadId === lead.id);
  if (idx >= 0) list[idx] = entry;
  else list.unshift(entry);
  writeJson(deptKey(deptId), list);
}

// убрать заявку из всех отделов (статус ушёл с «отдельских»)
export function removeFromDepts(leadId) {
  for (const deptId of Object.keys(DEPARTMENTS)) {
    const list = readJson(deptKey(deptId), []).filter(
      (e) => e.leadId !== leadId
    );
    writeJson(deptKey(deptId), list);
  }
}

// синхронизировать статус заявки с отправкой в отдел
export function syncHandoff(lead, owner) {
  const deptId = STATUS_DEPT[lead.status];
  if (deptId) forwardToDept(lead, owner, deptId);
  else removeFromDepts(lead.id);
}

// изменить статус заявки в хранилище её владельца (менеджера)
export function setOwnerLeadStatus(ownerUsername, leadId, status) {
  const list = readJson(managerKey(ownerUsername), []);
  writeJson(
    managerKey(ownerUsername),
    list.map((l) => (l.id === leadId ? { ...l, status } : l))
  );
}