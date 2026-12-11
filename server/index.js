// СтройCRM API — Express + SQLite, JWT, серверный RBAC.
// Этап 1 роадмапа: компании → сотрудники → роли → заявки → документы.
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { db, seedIfEmpty, UPLOADS_DIR } from './db.js';

const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'stroycrm-dev-secret-change-me';
const DOC_MAX_SIZE = 2 * 1024 * 1024; // 2 МБ
const DOC_ACCEPT = ['.pdf', '.xls', '.xlsx', '.doc', '.docx'];

// какой отдел ведёт статус заявки (серверная копия правила из фронта)
const STATUS_DEPT = {
  legal: 'legal',
  quote: 'accounting',
  contract: 'accounting',
  accounting: 'accounting',
  construction: 'construction',
};

seedIfEmpty();

const app = express();
app.use(cors());
app.use(express.json({ limit: '4mb' }));

// ---------- утилиты ----------
const publicUser = (u) => ({
  id: u.id, companyId: u.company_id, name: u.name, username: u.username, role: u.role,
});
const publicCompany = (c) => ({
  id: c.id, name: c.name, modules: JSON.parse(c.modules), createdAt: c.created_at,
});
const publicLead = (l) => ({
  id: l.id, companyId: l.company_id, owner: l.owner,
  ownerName: l.owner_name || l.owner,
  title: l.title, client: l.client, phone: l.phone, object: l.object,
  comment: l.comment, status: l.status,
  docCount: l.doc_count || 0,
  createdAt: l.created_at, updatedAt: l.updated_at,
});
const publicDoc = (d) => ({
  id: d.id, leadId: d.lead_id, name: d.name, mime: d.mime, size: d.size,
  uploadedBy: d.uploaded_by, createdAt: d.created_at,
});

function audit(companyId, userName, leadId, action, details = '') {
  db.prepare(
    `INSERT INTO audit_log (company_id, user_name, lead_id, action, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(companyId, userName, leadId, action, details, new Date().toISOString());
}

function canAccess(user, company, moduleId) {
  if (!company.modules.includes(moduleId)) return false;
  if (user.role === 'director') return true;
  return user.role === moduleId;
}

function canEditLead(lead, user) {
  if (user.role === 'director') return true;
  if (lead.owner === user.username) return true;
  return STATUS_DEPT[lead.status] === user.role;
}

const canUploadDocs = (user) =>
  ['director', 'legal', 'accounting'].includes(user.role);

// ---------- авторизация ----------
function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Нужен вход в систему' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.uid);
    if (!user) return res.status(401).json({ error: 'Пользователь не найден' });
    const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(user.company_id);
    if (!company) return res.status(401).json({ error: 'Компания не найдена' });
    req.user = user;
    req.company = company;
    next();
  } catch {
    return res.status(401).json({ error: 'Сессия истекла, войдите заново' });
  }
}

const sign = (user) =>
  jwt.sign({ uid: user.id }, JWT_SECRET, { expiresIn: '30d' });

// ---------- публичные ----------
app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.get('/api/companies', (_req, res) => {
  const list = db.prepare('SELECT * FROM companies ORDER BY created_at').all();
  res.json(list.map(publicCompany));
});

// демо-подсказка для экрана входа: аккаунты с паролем demo123
app.get('/api/companies/:id/demo-accounts', (req, res) => {
  const users = db.prepare(
    'SELECT username, name, password_hash FROM users WHERE company_id = ?'
  ).all(req.params.id);
  res.json(
    users
      .filter((u) => bcrypt.compareSync('demo123', u.password_hash))
      .map((u) => ({ username: u.username, name: u.name }))
  );
});

// одноразовый перенос данных из localStorage старой версии
app.post('/api/import/local', (req, res) => {
  const { companies } = req.body || {};
  if (!Array.isArray(companies)) return res.status(400).json({ error: 'Некорректные данные' });
  const now = new Date().toISOString();
  const imported = [];
  for (const c of companies) {
    if (!c.name?.trim()) continue;
    const exists = db.prepare('SELECT id FROM companies WHERE lower(name) = lower(?)').get(c.name.trim());
    if (exists) continue;
    const companyId = crypto.randomUUID();
    db.prepare('INSERT INTO companies (id, name, modules, created_at) VALUES (?, ?, ?, ?)')
      .run(companyId, c.name.trim(), JSON.stringify(c.modules || []), now);
    for (const u of c.users || []) {
      if (!u.username || !u.password) continue;
      db.prepare(
        `INSERT INTO users (id, company_id, name, username, password_hash, role, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), companyId, u.name || u.username, String(u.username).toLowerCase(), bcrypt.hashSync(String(u.password), 10), u.role || 'sales', now);
    }
    for (const l of c.leads || []) {
      if (!l.title?.trim()) continue;
      const leadId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO leads (id, company_id, owner, title, client, phone, object, comment, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(leadId, companyId, l.ownerUsername || 'import', l.title, l.client || '', l.phone || '', l.object || '', l.comment || '', l.status || 'new', l.createdAt || now, l.updatedAt || now);
      for (const d of l.documents || []) {
        if (!d.name || !d.dataUrl) continue;
        const ext = DOC_ACCEPT.find((e) => d.name.toLowerCase().endsWith(e)) || '.bin';
        const docId = crypto.randomUUID();
        const base64 = String(d.dataUrl).includes(',') ? String(d.dataUrl).split(',')[1] : d.dataUrl;
        const storedPath = join(UPLOADS_DIR, docId + ext);
        writeFileSync(storedPath, Buffer.from(base64, 'base64'));
        db.prepare(
          `INSERT INTO documents (id, company_id, lead_id, name, mime, size, stored_path, uploaded_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(docId, companyId, leadId, d.name, d.mime || '', d.size || 0, storedPath, d.uploadedBy || 'import', l.createdAt || now);
      }
    }
    imported.push(c.name.trim());
  }
  res.json({ imported });
});

// ---------- регистрация и вход ----------
app.post('/api/auth/register', (req, res) => {
  const { companyName, modules, director } = req.body || {};
  if (!companyName?.trim()) return res.status(400).json({ error: 'Укажите название компании' });
  if (!Array.isArray(modules) || !modules.length) return res.status(400).json({ error: 'Выберите хотя бы один модуль' });
  if (!director?.name?.trim() || !director?.username || !director?.password) {
    return res.status(400).json({ error: 'Заполните данные директора' });
  }
  if (!/^[a-z0-9_.-]{3,20}$/i.test(director.username)) {
    return res.status(400).json({ error: 'Логин: 3–20 символов, латиница и цифры' });
  }
  if (String(director.password).length < 4) {
    return res.status(400).json({ error: 'Пароль минимум 4 символа' });
  }

  const now = new Date().toISOString();
  const companyId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  db.prepare('INSERT INTO companies (id, name, modules, created_at) VALUES (?, ?, ?, ?)')
    .run(companyId, companyName.trim(), JSON.stringify(modules), now);
  db.prepare(
    `INSERT INTO users (id, company_id, name, username, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, ?, 'director', ?)`
  ).run(userId, companyId, director.name.trim(), director.username.toLowerCase(), bcrypt.hashSync(director.password, 10), now);
  audit(companyId, director.name.trim(), null, 'company.registered', companyName.trim());

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
  res.json({ token: sign(user), user: publicUser(user), company: publicCompany(company) });
});

app.post('/api/auth/login', (req, res) => {
  const { companyId, username, password } = req.body || {};
  const user = db.prepare(
    'SELECT * FROM users WHERE company_id = ? AND username = ?'
  ).get(companyId, String(username || '').toLowerCase());
  if (!user || !bcrypt.compareSync(String(password || ''), user.password_hash)) {
    return res.status(401).json({ error: 'Неверный логин или пароль' });
  }
  const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(user.company_id);
  res.json({ token: sign(user), user: publicUser(user), company: publicCompany(company) });
});

app.get('/api/me', auth, (req, res) => {
  res.json({ user: publicUser(req.user), company: publicCompany(req.company) });
});

// ---------- сотрудники (только директор) ----------
app.get('/api/employees', auth, (req, res) => {
  if (req.user.role !== 'director') return res.status(403).json({ error: 'Только директор' });
  const users = db.prepare(
    'SELECT * FROM users WHERE company_id = ? ORDER BY created_at'
  ).all(req.user.company_id);
  res.json(users.map(publicUser));
});

app.post('/api/employees', auth, (req, res) => {
  if (req.user.role !== 'director') return res.status(403).json({ error: 'Только директор' });
  const { name, username, password, role } = req.body || {};
  const company = publicCompany(req.company);
  if (!name?.trim() || !username || !password) {
    return res.status(400).json({ error: 'Заполните имя, логин и пароль' });
  }
  if (!/^[a-z0-9_.-]{3,20}$/i.test(username)) {
    return res.status(400).json({ error: 'Логин: 3–20 символов, латиница и цифры' });
  }
  if (String(password).length < 4) return res.status(400).json({ error: 'Пароль минимум 4 символа' });
  if (!company.modules.includes(role) && role !== 'director') {
    return res.status(400).json({ error: 'Этот модуль не подключён в компании' });
  }
  const exists = db.prepare(
    'SELECT id FROM users WHERE company_id = ? AND username = ?'
  ).get(req.user.company_id, String(username).toLowerCase());
  if (exists) return res.status(409).json({ error: 'Такой логин уже занят' });

  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO users (id, company_id, name, username, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, req.user.company_id, name.trim(), String(username).toLowerCase(), bcrypt.hashSync(password, 10), role, new Date().toISOString());
  audit(req.user.company_id, req.user.name, null, 'employee.added', `${username} (${role})`);

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  res.json(publicUser(user));
});

app.delete('/api/employees/:username', auth, (req, res) => {
  if (req.user.role !== 'director') return res.status(403).json({ error: 'Только директор' });
  const username = req.params.username.toLowerCase();
  if (username === req.user.username) {
    return res.status(400).json({ error: 'Нельзя удалить самого себя' });
  }
  const target = db.prepare(
    'SELECT * FROM users WHERE company_id = ? AND username = ?'
  ).get(req.user.company_id, username);
  if (!target) return res.status(404).json({ error: 'Сотрудник не найден' });
  db.prepare('DELETE FROM users WHERE id = ?').run(target.id);
  audit(req.user.company_id, req.user.name, null, 'employee.removed', username);
  res.json({ ok: true });
});

// ---------- заявки ----------
app.get('/api/leads', auth, (req, res) => {
  const rows = db.prepare(
    `SELECT l.*, u.name AS owner_name,
            (SELECT COUNT(*) FROM documents d WHERE d.lead_id = l.id) AS doc_count
     FROM leads l
     LEFT JOIN users u ON u.company_id = l.company_id AND u.username = l.owner
     WHERE l.company_id = ? ORDER BY l.created_at DESC`
  ).all(req.user.company_id);
  res.json(rows.map(publicLead));
});

app.post('/api/leads', auth, (req, res) => {
  const b = req.body || {};
  if (!b.title?.trim()) return res.status(400).json({ error: 'Укажите название заявки' });
  if (!canAccess(req.user, req.company, 'sales')) {
    return res.status(403).json({ error: 'Нет доступа к продажам' });
  }
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const owner = req.user.role === 'director' && b.owner ? b.owner : req.user.username;
  db.prepare(
    `INSERT INTO leads (id, company_id, owner, title, client, phone, object, comment, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`
  ).run(id, req.user.company_id, owner, b.title.trim(), b.client || '', b.phone || '', b.object || '', b.comment || '', now, now);
  audit(req.user.company_id, req.user.name, id, 'lead.created', b.title.trim());
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
  res.json(publicLead(lead));
});

app.patch('/api/leads/:id', auth, (req, res) => {
  const lead = db.prepare(
    'SELECT * FROM leads WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  if (!canEditLead(lead, req.user)) {
    return res.status(403).json({ error: 'Заявка сейчас в другом отделе — редактирование недоступно' });
  }
  const b = req.body || {};
  const fields = ['title', 'client', 'phone', 'object', 'comment', 'status'];
  const sets = [];
  const vals = [];
  for (const f of fields) {
    if (b[f] !== undefined) { sets.push(`${f} = ?`); vals.push(b[f]); }
  }
  if (!sets.length) return res.status(400).json({ error: 'Нечего обновлять' });
  const details = [];
  if (b.status && b.status !== lead.status) details.push(`статус: ${lead.status} → ${b.status}`);
  db.prepare(`UPDATE leads SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`)
    .run(...vals, new Date().toISOString(), lead.id);
  if (details.length) audit(req.user.company_id, req.user.name, lead.id, 'lead.updated', details.join('; '));
  const updated = db.prepare('SELECT * FROM leads WHERE id = ?').get(lead.id);
  res.json(publicLead(updated));
});

app.delete('/api/leads/:id', auth, (req, res) => {
  const lead = db.prepare(
    'SELECT * FROM leads WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  if (req.user.role !== 'director' && lead.owner !== req.user.username) {
    return res.status(403).json({ error: 'Удалить может автор или директор' });
  }
  const docs = db.prepare('SELECT stored_path FROM documents WHERE lead_id = ?').all(lead.id);
  for (const d of docs) if (existsSync(d.stored_path)) rmSync(d.stored_path);
  db.prepare('DELETE FROM documents WHERE lead_id = ?').run(lead.id);
  db.prepare('DELETE FROM leads WHERE id = ?').run(lead.id);
  audit(req.user.company_id, req.user.name, null, 'lead.deleted', lead.title);
  res.json({ ok: true });
});

// ---------- документы ----------
app.get('/api/leads/:id/documents', auth, (req, res) => {
  const lead = db.prepare(
    'SELECT * FROM leads WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  const docs = db.prepare(
    'SELECT * FROM documents WHERE lead_id = ? ORDER BY created_at'
  ).all(lead.id);
  res.json(docs.map(publicDoc));
});

app.post('/api/leads/:id/documents', auth, (req, res) => {
  const lead = db.prepare(
    'SELECT * FROM leads WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  if (!canUploadDocs(req.user)) {
    return res.status(403).json({ error: 'Загружать документы могут юрист, бухгалтер и директор' });
  }
  const { name, mime, size, dataUrl } = req.body || {};
  if (!name?.trim() || !dataUrl) return res.status(400).json({ error: 'Файл не передан' });
  const ext = DOC_ACCEPT.find((e) => name.toLowerCase().endsWith(e));
  if (!ext) return res.status(400).json({ error: 'Допустимые форматы: PDF, Excel, Word' });
  if (size > DOC_MAX_SIZE) return res.status(400).json({ error: 'Файл больше 2 МБ' });

  const id = crypto.randomUUID();
  const base64 = String(dataUrl).includes(',') ? String(dataUrl).split(',')[1] : dataUrl;
  const storedPath = join(UPLOADS_DIR, `${id}${ext}`);
  writeFileSync(storedPath, Buffer.from(base64, 'base64'));
  db.prepare(
    `INSERT INTO documents (id, company_id, lead_id, name, mime, size, stored_path, uploaded_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, req.user.company_id, lead.id, name.trim(), mime || '', size || 0, storedPath, req.user.name, new Date().toISOString());
  audit(req.user.company_id, req.user.name, lead.id, 'document.uploaded', name.trim());

  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
  res.json(publicDoc(doc));
});

app.get('/api/documents/:id/file', auth, (req, res) => {
  const doc = db.prepare(
    'SELECT * FROM documents WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!doc || !existsSync(doc.stored_path)) return res.status(404).json({ error: 'Файл не найден' });
  res.setHeader('Content-Type', doc.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(doc.name)}`);
  res.end(readFileSync(doc.stored_path));
});

app.delete('/api/leads/:id/documents/:docId', auth, (req, res) => {
  const doc = db.prepare(
    'SELECT * FROM documents WHERE id = ? AND company_id = ? AND lead_id = ?'
  ).get(req.params.docId, req.user.company_id, req.params.id);
  if (!doc) return res.status(404).json({ error: 'Документ не найден' });
  if (req.user.role !== 'director' && doc.uploaded_by !== req.user.name) {
    return res.status(403).json({ error: 'Удалить может автор файла или директор' });
  }
  if (existsSync(doc.stored_path)) rmSync(doc.stored_path);
  db.prepare('DELETE FROM documents WHERE id = ?').run(doc.id);
  audit(req.user.company_id, req.user.name, doc.lead_id, 'document.removed', doc.name);
  res.json({ ok: true });
});

// ---------- история заявки (аудит) ----------
app.get('/api/leads/:id/history', auth, (req, res) => {
  const rows = db.prepare(
    `SELECT * FROM audit_log WHERE lead_id = ? AND company_id = ? ORDER BY created_at`
  ).all(req.params.id, req.user.company_id);
  res.json(rows.map((r) => ({
    id: r.id, userName: r.user_name, action: r.action, details: r.details, createdAt: r.created_at,
  })));
});

app.listen(PORT, () => {
  console.log(`[stroycrm] API на http://localhost:${PORT}`);
});