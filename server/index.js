// СтройCRM API — Express + SQLite, JWT, серверный RBAC.
// Этап 1 роадмапа: компании → сотрудники → роли → заявки → документы.
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { readFileSync, writeFileSync, rmSync, existsSync, statSync, copyFileSync, mkdirSync } from 'node:fs';
import { unzipBuffer } from './zip.js';
import { join, basename, extname, dirname } from 'node:path';
import { execFile } from 'node:child_process';
import { createSign } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { db, seedIfEmpty, UPLOADS_DIR } from './db.js';
import { daeToGlb } from '../src/dae/daeToGlb.js';
import { simpleParser } from 'mailparser';
import { createServer as createNetServer } from 'node:net';

const __dirname = dirname(fileURLToPath(import.meta.url));

const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'stroycrm-dev-secret-change-me';
const DOC_MAX_SIZE = 2 * 1024 * 1024; // 2 МБ
// BIMx-прогулки и 3D-модели бывают тяжёлыми — для них отдельный лимит
const DOC_MAX_SIZE_BIG = 150 * 1024 * 1024; // 150 МБ
const maxDocSize = (name) =>
  /\.(bimx|glb|dae|zip)$/i.test(String(name || '')) ? DOC_MAX_SIZE_BIG : DOC_MAX_SIZE;
const DOC_ACCEPT = ['.pdf', '.xls', '.xlsx', '.doc', '.docx', '.bimx', '.glb', '.dae', '.zip'];

// какой отдел ведёт статус заявки (серверная копия правила из фронта)
const STATUS_DEPT = {
  legal: 'legal',
  quote: 'accounting',
  contract: 'accounting',
  accounting: 'accounting',
  construction: 'construction',
};

seedIfEmpty();

// Подключение новых модулей к уже существующим компаниям (роадмап v1.1)
{
  const NEW_MODULES = ['estimates', 'purchases', 'objects'];
  const rows = db.prepare('SELECT id, modules FROM companies').all();
  const upd = db.prepare('UPDATE companies SET modules = ? WHERE id = ?');
  for (const c of rows) {
    let mods = [];
    try { mods = JSON.parse(c.modules); } catch { mods = []; }
    const add = NEW_MODULES.filter((m) => !mods.includes(m));
    if (add.length) upd.run(JSON.stringify([...mods, ...add]), c.id);
  }
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '200mb' }));

// ---------- HTTPS / Let's Encrypt ----------
// файлы HTTP-01 челленджей win-acme (валидация webdir), отдаём через Express
const ACME_DIR = join(__dirname, '..', '..', 'tools', 'certs', 'acme');
app.use('/.well-known/acme-challenge', express.static(ACME_DIR));
// редирект http → https только для боевого домена и только незащищённых запросов
// (localhost и IP остаются на http; на https уже пришшедшем — не трогаем)
app.use((req, res, next) => {
  const host = (req.headers.host || '').split(':')[0];
  const secure = req.socket?.encrypted === true;
  if (!secure && (host === 'stroycrm-pro.ru' || host === 'www.stroycrm-pro.ru'
      || host === 'admin.stroycrm-pro.ru')
      && !req.path.startsWith('/.well-known/')) {
    return res.redirect(301, `https://${host}${req.originalUrl}`);
  }
  next();
});

// ---------- утилиты ----------
const publicUser = (u) => ({
  id: u.id, companyId: u.company_id, name: u.name, username: u.username, role: u.role,
  roleId: u.role_id || null,
  roleName: u.role_name || roleNameOf(u),
  perms: u.perms || null,
  mustChangePassword: !!u.must_change_password,
  platformAdmin: !!u.platform_admin,
});
const publicCompany = (c) => ({
  id: c.id, name: c.name, modules: JSON.parse(c.modules), createdAt: c.created_at,
  tariff: c.tariff || 'starter',
  features: tarFeatures(c),
});
const publicLead = (l) => ({
  id: l.id, companyId: l.company_id, owner: l.owner,
  ownerName: l.owner_name || l.owner,
  title: l.title, client: l.client, phone: l.phone, object: l.object,
  comment: l.comment, status: l.status,
  deadline: l.deadline || '',
  docCount: l.doc_count || 0,
  createdAt: l.created_at, updatedAt: l.updated_at,
});
const publicDoc = (d) => ({
  id: d.id, leadId: d.lead_id, name: d.name, mime: d.mime, size: d.size,
  uploadedBy: d.uploaded_by, createdAt: d.created_at,
  clientVisible: !!d.client_visible,
});

function audit(companyId, userName, leadId, action, details = '') {
  db.prepare(
    `INSERT INTO audit_log (company_id, user_name, lead_id, action, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(companyId, userName, leadId, action, details, new Date().toISOString());
}

// ---------- разрешения (роли + свои роли компании) ----------
// Разрешение = id модуля или специальный раздел. Директор имеет все.
const SPECIAL_PERMS = ['employees', 'settings', 'automation', 'analytics', 'documents', 'manage_leads', 'director'];
const ALL_PERMS = [
  'accounting', 'sales', 'legal', 'construction',
  'estimates', 'purchases', 'objects',
  ...SPECIAL_PERMS,
];
// Встроенные роли → разрешения (зеркало старых правил: MODULE_OWNER/EXTRA).
const ROLE_PERMS = {
  director: ALL_PERMS,
  sales: ['sales', 'objects'],
  accounting: ['accounting', 'estimates', 'objects', 'documents'],
  construction: ['construction', 'purchases', 'objects', 'documents'],
  legal: ['legal', 'objects', 'documents'],
  supply: ['estimates', 'purchases', 'objects'],
};
// Базовые роли (строка users.role); своя роль хранится в users.role_id.
const KNOWN_ROLES = ['director', 'sales', 'accounting', 'construction', 'supply', 'legal'];

// Миграция разрешений: своим «директорским» ролям (полный набор прежних прав)
// добавляем право управления заявками, чтобы перенос заявок работал и у них.
{
  const rows = db.prepare('SELECT id, perms FROM custom_roles').all();
  const upd = db.prepare('UPDATE custom_roles SET perms = ? WHERE id = ?');
  for (const r of rows) {
    let perms = [];
    try { perms = JSON.parse(r.perms || '[]'); } catch { perms = []; }
    const directorLevel =
      !perms.includes('manage_leads') &&
      ALL_PERMS.filter((p) => p !== 'manage_leads').every((p) => perms.includes(p));
    if (directorLevel) upd.run(JSON.stringify([...perms, 'manage_leads']), r.id);
  }
}
// Разрешения пользователя: своя роль (role_id) переопределяет встроенную.
// Модули, выключенные в настройках компании, разрешений не дают.
function permsFor(user, company) {
  let perms;
  if (user.role === 'director') perms = ALL_PERMS.slice();
  else if (user.role_id) {
    const r = db
      .prepare('SELECT perms FROM custom_roles WHERE id = ? AND company_id = ?')
      .get(user.role_id, user.company_id);
    perms = r ? JSON.parse(r.perms || '[]') : ROLE_PERMS[user.role] || [];
  } else perms = ROLE_PERMS[user.role] || [];
  // «Права директора»: галочка даёт все возможности директора,
  // остальные разрешения ролей при этом не меняются
  if (perms.includes('director')) perms = ALL_PERMS.slice();
  let mods = [];
  try {
    mods = JSON.parse(company.modules || '[]');
  } catch {
    mods = [];
  }
  const modSet = new Set(mods);
  return perms.filter((p) => SPECIAL_PERMS.includes(p) || modSet.has(p));
}
const hasPerm = (req, key) => (req.user.perms || []).includes(key);
const roleNameOf = (user) => {
  if (!user.role_id) return null;
  const r = db
    .prepare('SELECT name FROM custom_roles WHERE id = ? AND company_id = ?')
    .get(user.role_id, user.company_id);
  return r ? r.name : null;
};

// Доступ к модулю: разрешение пользователя + модуль подключён к компании.
function canAccess(user, company, moduleId) {
  if (!company.modules.includes(moduleId)) return false;
  if (Array.isArray(user.perms)) return user.perms.includes(moduleId);
  if (user.role === 'director') return true;
  if (user.role === moduleId) return true;
  return false;
}

function canEditLead(lead, user) {
  if ((user.perms || []).includes('manage_leads')) return true;
  if (lead.owner === user.username) return true;
  return STATUS_DEPT[lead.status] === user.role;
}

// Привилегии директора: просмотр всех заявок, перенос и удаление чужих.
// Разрешение «Заявки» (manage_leads) — базовое: работа с заявками без
// просмотра чужих и переноса.
const isDirectorPriv = (user) =>
  user.role === 'director' || (user.perms || []).includes('director');

const canUploadDocs = (user) => (user.perms || []).includes('documents');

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
    // разрешения считаются один раз на запрос и кладутся на пользователя
    req.user.perms = permsFor(user, company);
    // доступ из Android-приложения только на тарифах с features.app
    if (req.headers['x-client'] === 'android' && !tarFeatures(company).app) {
      return res.status(403).json({
        error: 'Android-приложение недоступно на тарифе «Старт». Перейдите на тариф «Бизнес» в настройках.',
      });
    }
    next();
  } catch {
    return res.status(401).json({ error: 'Сессия истекла, войдите заново' });
  }
}

const sign = (user) =>
  jwt.sign({ uid: user.id }, JWT_SECRET, { expiresIn: '30d' });

// ---------- публичные ----------
app.get('/api/health', (_req, res) => res.json({ ok: true }));

// версия Android-приложения: приложение сверяется с ней при запуске и само
// скачивает новый APK. Файл server/data/app-version.json обновляется вместе
// со сборкой APK; без него отдаётся версия 1.
app.get('/api/app/version', (_req, res) => {
  let info = { versionCode: 1, versionName: '1.0' };
  try {
    const raw = readFileSync(join(__dirname, 'data', 'app-version.json'), 'utf8');
    const j = JSON.parse(raw);
    if (Number.isInteger(j.versionCode)) {
      info = { versionCode: j.versionCode, versionName: String(j.versionName || j.versionCode) };
    }
  } catch { /* нет файла — дефолтная версия */ }
  res.set('Cache-Control', 'no-store');
  res.json({ ...info, apkUrl: '/stroycrm.apk' });
});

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
  user.perms = permsFor(user, company);
  res.json({ token: sign(user), user: publicUser(user), company: publicCompany(company) });
});

app.post('/api/auth/login', (req, res) => {
  const { companyId, username, password } = req.body || {};
  let user;
  if (companyId) {
    user = db.prepare(
      'SELECT * FROM users WHERE company_id = ? AND username = ?'
    ).get(companyId, String(username || '').toLowerCase());
  } else {
    // вход без компании: только администраторы платформы (админ-панель)
    user = db.prepare(
      'SELECT * FROM users WHERE platform_admin = 1 AND username = ?'
    ).get(String(username || '').toLowerCase());
  }
  if (!user || !bcrypt.compareSync(String(password || ''), user.password_hash)) {
    return res.status(401).json({ error: 'Неверный логин или пароль' });
  }
  const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(user.company_id);
  user.perms = permsFor(user, company);
  // тариф «Старт» не даёт доступа через Android-приложение (заголовок X-Client)
  if (req.headers['x-client'] === 'android' && !tarFeatures(company).app) {
    return res.status(403).json({
      error: 'Android-приложение недоступно на тарифе «Старт». Войдите через веб-версию или перейдите на тариф «Бизнес» в настройках.',
    });
  }
  res.json({ token: sign(user), user: publicUser(user), company: publicCompany(company) });
});

app.get('/api/me', auth, (req, res) => {
  res.json({ user: publicUser(req.user), company: publicCompany(req.company) });
});

// смена собственного пароля; снимает флаг обязательной смены
app.post('/api/me/password', auth, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!bcrypt.compareSync(String(currentPassword || ''), req.user.password_hash)) {
    return res.status(400).json({ error: 'Текущий пароль неверен' });
  }
  const pwd = String(newPassword || '');
  if (pwd.length < 6) {
    return res.status(400).json({ error: 'Новый пароль — минимум 6 символов' });
  }
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?')
    .run(bcrypt.hashSync(pwd, 10), req.user.id);
  audit(req.user.company_id, req.user.name, null, 'password.changed', req.user.username);
  res.json({ ok: true });
});

// ---------- админ-панель платформы (admin.stroycrm-pro.ru) ----------
function adminAuth(req, res, next) {
  if (!req.user?.platform_admin) {
    return res.status(403).json({ error: 'Доступ только у администратора платформы' });
  }
  next();
}

const count = (sql, ...args) => db.prepare(sql).get(...args)?.n ?? 0;

// сводка по платформе: количество сущностей и последние события
app.get('/api/admin/overview', auth, adminAuth, (_req, res) => {
  res.json({
    companies: count('SELECT COUNT(*) AS n FROM companies'),
    users: count('SELECT COUNT(*) AS n FROM users'),
    leads: count('SELECT COUNT(*) AS n FROM leads'),
    estimates: count('SELECT COUNT(*) AS n FROM estimates'),
    purchases: count('SELECT COUNT(*) AS n FROM purchases'),
    objects: count('SELECT COUNT(*) AS n FROM objects'),
    documents: count('SELECT COUNT(*) AS n FROM documents'),
    photos: count('SELECT COUNT(*) AS n FROM photo_reports'),
    portalLinks: count('SELECT COUNT(*) AS n FROM portal_links'),
    mailMessages: count('SELECT COUNT(*) AS n FROM mail_inbox_log'),
    last7d: {
      companies: count(`SELECT COUNT(*) AS n FROM companies WHERE created_at >= ?`,
        new Date(Date.now() - 7 * 864e5).toISOString()),
      users: count(`SELECT COUNT(*) AS n FROM users WHERE created_at >= ?`,
        new Date(Date.now() - 7 * 864e5).toISOString()),
      leads: count(`SELECT COUNT(*) AS n FROM leads WHERE created_at >= ?`,
        new Date(Date.now() - 7 * 864e5).toISOString()),
    },
    uptimeSec: Math.round(process.uptime()),
  });
});

// список компаний с количеством сотрудников, заявок и документов
app.get('/api/admin/companies', auth, adminAuth, (_req, res) => {
  const companies = db.prepare('SELECT * FROM companies ORDER BY created_at DESC').all();
  res.json(companies.map((c) => {
    let integrations = {};
    try { integrations = JSON.parse(c.integrations || '{}'); } catch { /* пусто */ }
    return {
      id: c.id,
      name: c.name,
      modules: JSON.parse(c.modules),
      tariff: c.tariff || 'starter',
      createdAt: c.created_at,
      users: count('SELECT COUNT(*) AS n FROM users WHERE company_id = ?', c.id),
      leads: count('SELECT COUNT(*) AS n FROM leads WHERE company_id = ?', c.id),
      documents: count('SELECT COUNT(*) AS n FROM documents WHERE company_id = ?', c.id),
      storageBytes: db.prepare(
        'SELECT COALESCE(SUM(size), 0) AS s FROM documents WHERE company_id = ?'
      ).get(c.id)?.s || 0,
      mailImport: !!(c.mail_import && JSON.parse(c.mail_import || '{}').address),
    };
  }));
});

// карточка компании: пользователи, заявки, почта, журнал
app.get('/api/admin/companies/:id', auth, adminAuth, (req, res) => {
  const c = db.prepare('SELECT * FROM companies WHERE id = ?').get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Компания не найдена' });
  const users = db.prepare(
    'SELECT id, name, username, role, created_at, platform_admin FROM users WHERE company_id = ? ORDER BY created_at'
  ).all(c.id).map((u) => ({ ...u, platformAdmin: !!u.platform_admin }));
  const leads = db.prepare(
    'SELECT id, title, client, status, owner, created_at FROM leads WHERE company_id = ? ORDER BY created_at DESC LIMIT 50'
  ).all(c.id);
  const mail = db.prepare(
    'SELECT id, from_addr, subject, status, created_at FROM mail_inbox_log WHERE company_id = ? ORDER BY created_at DESC LIMIT 20'
  ).all(c.id);
  res.json({ company: { id: c.id, name: c.name, createdAt: c.created_at }, users, leads, mail });
});

// общий журнал событий (последние 100)
app.get('/api/admin/audit', auth, adminAuth, (_req, res) => {
  const rows = db.prepare(
    `SELECT a.*, c.name AS company_name FROM audit_log a
     LEFT JOIN companies c ON c.id = a.company_id
     ORDER BY a.created_at DESC LIMIT 100`
  ).all();
  res.json(rows.map((r) => ({
    id: r.id, company: r.company_name || '', userName: r.user_name,
    action: r.action, details: r.details, createdAt: r.created_at,
  })));
});

// выдача/снятие прав администратора платформы
app.post('/api/admin/users/:id/platform-admin', auth, adminAuth, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u) return res.status(404).json({ error: 'Пользователь не найден' });
  const flag = req.body?.platformAdmin ? 1 : 0;
  db.prepare('UPDATE users SET platform_admin = ? WHERE id = ?').run(flag, u.id);
  audit(u.company_id, req.user.name, null, 'admin.platform',
    `${u.username}: ${flag ? 'выдан' : 'снят'} доступ админ-панели`);
  res.json({ ok: true, platformAdmin: !!flag });
});

// ---------- сотрудники (только директор) ----------
app.get('/api/employees', auth, (req, res) => {
  if (!hasPerm(req, 'employees')) return res.status(403).json({ error: 'Раздел доступен директору или роли с правом «Сотрудники»' });
  const users = db.prepare(
    'SELECT * FROM users WHERE company_id = ? ORDER BY created_at'
  ).all(req.user.company_id);
  // perms нужны фронту: переназначение заявок доступно не только «sales»
  res.json(
    users.map((u) => {
      const p = publicUser(u);
      p.perms = permsFor(u, req.company);
      return p;
    })
  );
});

app.post('/api/employees', auth, (req, res) => {
  if (!hasPerm(req, 'employees')) return res.status(403).json({ error: 'Раздел доступен директору или роли с правом «Сотрудники»' });
  const { name, username, password, role, roleId } = req.body || {};
  const company = publicCompany(req.company);
  if (!name?.trim() || !username || !password) {
    return res.status(400).json({ error: 'Заполните имя, логин и пароль' });
  }
  if (!/^[a-z0-9_.-]{3,20}$/i.test(username)) {
    return res.status(400).json({ error: 'Логин: 3–20 символов, латиница и цифры' });
  }
  if (String(password).length < 4) return res.status(400).json({ error: 'Пароль минимум 4 символа' });
  // роль может совпадать с подключённым модулем, быть директором
  // или ролью снабжения (доступ к сметам, закупкам и объектам);
  // при своей роли (roleId) базовая роль — любая из известных
  const allowedRoles = ['director', 'supply', ...company.modules];
  if (roleId) {
    const cr = db
      .prepare('SELECT id FROM custom_roles WHERE id = ? AND company_id = ?')
      .get(roleId, req.user.company_id);
    if (!cr) return res.status(400).json({ error: 'Своя роль не найдена' });
    if (!KNOWN_ROLES.includes(role)) {
      return res.status(400).json({ error: 'Неизвестная базовая роль' });
    }
  } else if (!allowedRoles.includes(role)) {
    return res.status(400).json({ error: 'Эта роль или модуль не подключён в компании' });
  }
  const exists = db.prepare(
    'SELECT id FROM users WHERE company_id = ? AND username = ?'
  ).get(req.user.company_id, String(username).toLowerCase());
  if (exists) return res.status(409).json({ error: 'Такой логин уже занят' });

  // лимит пользователей по тарифу (батч 7)
  const tar = tariffOf(req.company);
  const userCount = db.prepare('SELECT COUNT(*) AS n FROM users WHERE company_id = ?').get(req.user.company_id).n;
  if (userCount >= tar.userLimit) {
    return res.status(400).json({
      error: `Достигнут лимит тарифа «${tar.title}»: ${tar.userLimit} сотрудников. Смените тариф в настройках.`,
    });
  }

  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO users (id, company_id, name, username, password_hash, role, role_id, must_change_password, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(id, req.user.company_id, name.trim(), String(username).toLowerCase(), bcrypt.hashSync(password, 10), role, roleId || '', new Date().toISOString());
  audit(req.user.company_id, req.user.name, null, 'employee.added', `${username} (${role})`);

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  res.json(publicUser(user));
});

app.delete('/api/employees/:username', auth, (req, res) => {
  if (!hasPerm(req, 'employees')) return res.status(403).json({ error: 'Раздел доступен директору или роли с правом «Сотрудники»' });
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

// изменение сотрудника: имя, базовая роль, своя роль (разрешения)
app.patch('/api/employees/:username', auth, (req, res) => {
  if (!hasPerm(req, 'employees')) {
    return res.status(403).json({ error: 'Раздел доступен директору или роли с правом «Сотрудники»' });
  }
  const username = req.params.username.toLowerCase();
  const target = db
    .prepare('SELECT * FROM users WHERE company_id = ? AND username = ?')
    .get(req.user.company_id, username);
  if (!target) return res.status(404).json({ error: 'Сотрудник не найден' });
  const { name, role, roleId, password, mustChangePassword } = req.body || {};
  const sets = [];
  const params = [];
  if (name !== undefined) {
    if (!String(name).trim()) return res.status(400).json({ error: 'Укажите имя' });
    sets.push('name = ?');
    params.push(String(name).trim());
  }
  // директор выдаёт новый пароль сотруднику
  if (password !== undefined && String(password).length) {
    if (String(password).length < 4) {
      return res.status(400).json({ error: 'Пароль минимум 4 символа' });
    }
    sets.push('password_hash = ?');
    params.push(bcrypt.hashSync(String(password), 10));
  }
  // принудительная смена пароля при следующем входе
  if (mustChangePassword !== undefined) {
    sets.push('must_change_password = ?');
    params.push(mustChangePassword ? 1 : 0);
  }
  if (roleId !== undefined) {
    if (!roleId) {
      sets.push('role_id = ?');
      params.push('');
    } else {
      const cr = db
        .prepare('SELECT id FROM custom_roles WHERE id = ? AND company_id = ?')
        .get(roleId, req.user.company_id);
      if (!cr) return res.status(400).json({ error: 'Своя роль не найдена' });
      sets.push('role_id = ?');
      params.push(roleId);
    }
  }
  if (role !== undefined) {
    const mods = publicCompany(req.company).modules;
    if (!KNOWN_ROLES.includes(role) && !mods.includes(role)) {
      return res.status(400).json({ error: 'Неизвестная роль' });
    }
    sets.push('role = ?');
    params.push(role);
  }
  if (!sets.length) return res.status(400).json({ error: 'Нечего менять' });
  params.push(target.id);
  db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  audit(req.user.company_id, req.user.name, null, 'employee.updated', username);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(target.id);
  user.perms = permsFor(user, req.company);
  res.json(publicUser(user));
});

// ---------- свои роли и комбинированные разрешения ----------
const canManageRoles = (req) => hasPerm(req, 'settings') || hasPerm(req, 'employees');

app.get('/api/roles', auth, (req, res) => {
  const roles = db
    .prepare('SELECT * FROM custom_roles WHERE company_id = ? ORDER BY created_at')
    .all(req.user.company_id);
  res.json(
    roles.map((r) => ({ id: r.id, name: r.name, perms: JSON.parse(r.perms || '[]') }))
  );
});

app.post('/api/roles', auth, (req, res) => {
  if (!canManageRoles(req)) return res.status(403).json({ error: 'Управление ролями — директору' });
  const { name, perms } = req.body || {};
  if (!String(name || '').trim()) return res.status(400).json({ error: 'Укажите название роли' });
  if (!Array.isArray(perms)) return res.status(400).json({ error: 'Укажите разрешения' });
  const clean = [...new Set(perms.filter((p) => ALL_PERMS.includes(p)))];
  const id = crypto.randomUUID();
  db.prepare(
    'INSERT INTO custom_roles (id, company_id, name, perms, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(id, req.user.company_id, String(name).trim(), JSON.stringify(clean), new Date().toISOString());
  audit(req.user.company_id, req.user.name, null, 'role.added', String(name).trim());
  res.json({ id, name: String(name).trim(), perms: clean });
});

app.patch('/api/roles/:id', auth, (req, res) => {
  if (!canManageRoles(req)) return res.status(403).json({ error: 'Управление ролями — директору' });
  const r = db
    .prepare('SELECT * FROM custom_roles WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.user.company_id);
  if (!r) return res.status(404).json({ error: 'Роль не найдена' });
  const { name, perms } = req.body || {};
  const sets = [];
  const params = [];
  if (name !== undefined) {
    if (!String(name).trim()) return res.status(400).json({ error: 'Укажите название роли' });
    sets.push('name = ?');
    params.push(String(name).trim());
  }
  if (perms !== undefined) {
    if (!Array.isArray(perms)) return res.status(400).json({ error: 'Укажите разрешения' });
    sets.push('perms = ?');
    params.push(JSON.stringify([...new Set(perms.filter((p) => ALL_PERMS.includes(p)))]));
  }
  if (!sets.length) return res.status(400).json({ error: 'Нечего менять' });
  params.push(r.id);
  db.prepare(`UPDATE custom_roles SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  audit(req.user.company_id, req.user.name, null, 'role.updated', r.name);
  res.json({ ok: true });
});

app.delete('/api/roles/:id', auth, (req, res) => {
  if (!canManageRoles(req)) return res.status(403).json({ error: 'Управление ролями — директору' });
  const r = db
    .prepare('SELECT * FROM custom_roles WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.user.company_id);
  if (!r) return res.status(404).json({ error: 'Роль не найдена' });
  // сотрудники с этой ролью возвращаются на свою базовую роль
  db.prepare('UPDATE users SET role_id = ? WHERE role_id = ? AND company_id = ?').run('', r.id, req.user.company_id);
  db.prepare('DELETE FROM custom_roles WHERE id = ?').run(r.id);
  audit(req.user.company_id, req.user.name, null, 'role.removed', r.name);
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

// проверить, что заявка принадлежит компании (при привязке сметы/объекта/закупки)
const validLeadId = (companyId, leadId) => {
  if (!leadId) return null;
  const l = db
    .prepare('SELECT id FROM leads WHERE id = ? AND company_id = ?')
    .get(String(leadId), companyId);
  return l ? l.id : null;
};

app.post('/api/leads', auth, (req, res) => {
  const b = req.body || {};
  if (!b.title?.trim()) return res.status(400).json({ error: 'Укажите название заявки' });
  if (!canAccess(req.user, req.company, 'sales')) {
    return res.status(403).json({ error: 'Нет доступа к продажам' });
  }
  // лимит заявок в месяц по тарифу (на «Старте» — 100)
  const q = leadQuota(req.company);
  if (q.limit && q.used >= q.limit) {
    return res.status(403).json({
      error: `Лимит тарифа «${tariffOf(req.company).title}»: ${q.limit} заявок в месяц — лимит исчерпан (${q.used}). Перейдите на тариф «Бизнес» в настройках.`,
    });
  }
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  let owner = isDirectorPriv(req.user) && b.owner ? b.owner : req.user.username;
  // автораспределение (роадмап 2.0): директор создаёт заявку без ответственного —
  // распределяем между продавцами выбранным способом (очередь или наименьшая загрузка).
  // на тарифах без автоматизаций (features.automation) не распределяем
  const auto = getAutomation(req.company);
  if (
    isDirectorPriv(req.user) &&
    tarFeatures(req.company).automation &&
    auto.autoAssign !== false &&
    !b.owner
  ) {
    const pick = pickSalesByMode(req.company.id, auto.assignMode, auto.assignPool);
    if (pick) owner = pick;
  }
  db.prepare(
    `INSERT INTO leads (id, company_id, owner, title, client, phone, object, comment, status, deadline, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?)`
  ).run(id, req.user.company_id, owner, b.title.trim(), b.client || '', b.phone || '', b.object || '', b.comment || '', b.deadline || '', now, now);
  audit(req.user.company_id, req.user.name, id, 'lead.created', b.title.trim());
  fireWebhooks(req.user.company_id, 'lead.created', { id, title: b.title.trim() });
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
  runAutomationRules(req.user.company_id, 'lead.created', lead);
  res.json(publicLead(lead));
});

// импорт заявок из Excel: клиент разбирает файл и присылает строки.
// статус и ответственный сверяются с сотрудниками компании,
// нераспознанные строки возвращаются в skipped
app.post('/api/leads/import', auth, (req, res) => {
  const rows = Array.isArray(req.body?.leads) ? req.body.leads : [];
  if (!rows.length) return res.status(400).json({ error: 'В файле нет строк для импорта' });
  if (!canAccess(req.user, req.company, 'sales')) {
    return res.status(403).json({ error: 'Нет доступа к продажам' });
  }
  const q = leadQuota(req.company);
  if (q.limit && q.used + rows.length > q.limit) {
    return res.status(403).json({
      error: `Лимит тарифа «${tariffOf(req.company).title}»: ${q.limit} заявок в месяц — в файле ${rows.length}, свободно ${Math.max(0, q.limit - q.used)}.`,
    });
  }
  const STATUS_IDS = new Set([
    'new', 'work', 'quote', 'contract', 'legal', 'accounting', 'construction', 'done', 'lost',
  ]);
  const STATUS_LABELS = {
    'новая': 'new',
    'в работе': 'work',
    'смета отправлена': 'quote',
    'договор отправлен': 'contract',
    'у юриста': 'legal',
    'у бухгалтера': 'accounting',
    'строительство': 'construction',
    'готово': 'done',
    'проиграна': 'lost',
  };
  const users = db
    .prepare('SELECT id, name, username FROM users WHERE company_id = ?')
    .all(req.user.company_id);
  const findUser = (v) => {
    const s = String(v || '').trim().toLowerCase();
    if (!s) return null;
    return users.find((u) => u.username === s || u.name.toLowerCase() === s) || null;
  };
  const now = new Date().toISOString();
  const skipped = [];
  let created = 0;
  rows.forEach((r, i) => {
    const rowNo = i + 1;
    const title = String(r.title || '').trim();
    if (!title) {
      skipped.push({ row: rowNo, title: '', reason: 'нет названия заявки' });
      return;
    }
    let owner = req.user.username;
    // ответственный из файла может не завестись в компании — тогда заявка
    // остаётся у импортирующего, а имя менеджера уходит в комментарий
    let extraNote = '';
    if (r.owner && String(r.owner).trim()) {
      const u = findUser(r.owner);
      if (u) owner = u.username;
      else extraNote = `; менеджер в файле: ${String(r.owner).trim()}`;
    }
    let status = 'new';
    const st = String(r.status || '').trim().toLowerCase().replace(/ё/g, 'е');
    if (st) {
      if (STATUS_IDS.has(st)) status = st;
      else if (STATUS_LABELS[st]) status = STATUS_LABELS[st];
      else {
        skipped.push({ row: rowNo, title, reason: `неизвестный статус «${r.status}»` });
        return;
      }
    }
    const deadline = String(r.deadline || '').trim();
    // дата создания из файла (если передана) — иначе текущий момент
    let createdAt = now;
    if (r.createdAt) {
      const d = new Date(r.createdAt);
      if (!isNaN(d.getTime())) createdAt = d.toISOString();
    }
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO leads (id, company_id, owner, title, client, phone, object, comment, status, deadline, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.user.company_id,
      owner,
      title,
      String(r.client || ''),
      String(r.phone || ''),
      String(r.object || ''),
      String(r.comment || '') + extraNote,
      status,
      deadline,
      createdAt,
      createdAt
    );
    audit(req.user.company_id, req.user.name, id, 'lead.created', `${title} (импорт)`);
    fireWebhooks(req.user.company_id, 'lead.created', { id, title });
    const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
    runAutomationRules(req.user.company_id, 'lead.created', lead);
    created += 1;
  });
  res.json({ created, skipped, total: rows.length });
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
  const details = [];
  const fields = ['title', 'client', 'phone', 'object', 'comment', 'status', 'deadline'];
  const sets = [];
  const vals = [];
  for (const f of fields) {
    if (b[f] !== undefined) { sets.push(`${f} = ?`); vals.push(b[f]); }
  }
  // директор может передать заявку другому продавцу
  if (b.owner !== undefined) {
    if (!isDirectorPriv(req.user)) {
      return res
        .status(403)
        .json({ error: 'Перенос заявок — привилегия директора' });
    }
    const target = db.prepare(
      'SELECT * FROM users WHERE company_id = ? AND username = ?'
    ).get(req.user.company_id, String(b.owner).toLowerCase());
    // цель переноса — сотрудник с доступом к продажам
    const tperms = permsFor(target, req.company) || [];
    if (!target || !(tperms.includes('manage_leads') || tperms.includes('sales'))) {
      return res
        .status(400)
        .json({ error: 'Новый ответственный — сотрудник с доступом к продажам' });
    }
    if (target.username !== lead.owner) {
      sets.push('owner = ?');
      vals.push(target.username);
      const oldName = db.prepare(
        'SELECT name FROM users WHERE company_id = ? AND username = ?'
      ).get(req.user.company_id, lead.owner);
      details.push(
        `передача: ${oldName ? oldName.name : lead.owner} → ${target.name}`
      );
    }
  }
  if (!sets.length) return res.status(400).json({ error: 'Нечего обновлять' });
  const statusChanged = b.status && b.status !== lead.status;
  if (statusChanged) details.push(`статус: ${lead.status} → ${b.status}`);
  db.prepare(`UPDATE leads SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`)
    .run(...vals, new Date().toISOString(), lead.id);
  if (details.length) audit(req.user.company_id, req.user.name, lead.id, 'lead.updated', details.join('; '));
  const updated = db.prepare('SELECT * FROM leads WHERE id = ?').get(lead.id);
  if (statusChanged) {
    fireWebhooks(req.user.company_id, 'lead.status_changed', {
      id: lead.id, from: lead.status, to: b.status,
    });
    runAutomationRules(req.user.company_id, 'lead.status_changed', updated, lead.status);
  }
  // уведомления: смена статуса и передача заявки (владельцу и директорам)
  if (statusChanged || b.owner !== undefined) {
    const targets = new Set([updated.owner]);
    for (const u of db.prepare(
      `SELECT username FROM users WHERE company_id = ? AND role = 'director'`
    ).all(req.user.company_id)) targets.add(u.username);
    for (const t of targets) {
      if (t === req.user.username) continue;
      if (statusChanged) {
        notify(req.user.company_id, t, lead.id, `Заявка «${updated.title}»: статус → ${b.status}`);
      } else {
        notify(req.user.company_id, t, lead.id, `Вам передали заявку «${updated.title}»`);
      }
    }
  }
  res.json(publicLead(updated));
});

app.delete('/api/leads/:id', auth, (req, res) => {
  const lead = db.prepare(
    'SELECT * FROM leads WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  if (!isDirectorPriv(req.user) && lead.owner !== req.user.username) {
    return res.status(403).json({ error: 'Удалить может автор или директор' });
  }
  const docs = db.prepare('SELECT stored_path FROM documents WHERE lead_id = ?').all(lead.id);
  for (const d of docs) if (existsSync(d.stored_path)) rmSync(d.stored_path);
  db.prepare('DELETE FROM documents WHERE lead_id = ?').run(lead.id);
  db.prepare('DELETE FROM leads WHERE id = ?').run(lead.id);
  audit(req.user.company_id, req.user.name, null, 'lead.deleted', lead.title);
  res.json({ ok: true });
});

// пакетное удаление выбранных заявок
app.post('/api/leads/bulk-delete', auth, (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
  if (!ids.length) return res.status(400).json({ error: 'Не выбраны заявки' });
  const isDir = isDirectorPriv(req.user);
  let deleted = 0;
  const skipped = [];
  for (const id of ids) {
    const lead = db
      .prepare('SELECT * FROM leads WHERE id = ? AND company_id = ?')
      .get(id, req.user.company_id);
    if (!lead) {
      skipped.push({ id, title: '', reason: 'заявка не найдена' });
      continue;
    }
    if (!isDir && lead.owner !== req.user.username) {
      skipped.push({ id: lead.id, title: lead.title, reason: 'нет прав на удаление' });
      continue;
    }
    const docs = db.prepare('SELECT stored_path FROM documents WHERE lead_id = ?').all(lead.id);
    for (const d of docs) if (existsSync(d.stored_path)) rmSync(d.stored_path);
    db.prepare('DELETE FROM documents WHERE lead_id = ?').run(lead.id);
    db.prepare('DELETE FROM leads WHERE id = ?').run(lead.id);
    audit(req.user.company_id, req.user.name, null, 'lead.deleted', lead.title);
    deleted += 1;
  }
  audit(
    req.user.company_id,
    req.user.name,
    null,
    'lead.bulk_deleted',
    `удалено заявок: ${deleted}`
  );
  res.json({ deleted, skipped });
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
  if (!ext) return res.status(400).json({ error: 'Допустимые форматы: PDF, Excel, Word, BIMx, GLB, DAE, ZIP' });
  if (size > maxDocSize(name)) {
    return res
      .status(400)
      .json({ error: maxDocSize(name) === DOC_MAX_SIZE_BIG ? 'Файл больше 150 МБ' : 'Файл больше 2 МБ' });
  }

  // квота хранилища по тарифу (батч 7)
  const tar = tariffOf(req.company);
  const used = storageUsedBytes(req.user.company_id);
  if (used + (size || 0) > tar.storageMb * 1024 * 1024) {
    return res.status(400).json({
      error: `Хранилище заполнено: лимит тарифа «${tar.title}» — ${tar.storageMb >= 1024 ? `${tar.storageMb / 1024} ГБ` : `${tar.storageMb} МБ`}. Смените тариф в настройках.`,
    });
  }

  const base64 = String(dataUrl).includes(',') ? String(dataUrl).split(',')[1] : dataUrl;

  // DAE и ZIP — промежуточные форматы: сохраняем только результат конверсии в GLB
  if (ext === '.dae' || ext === '.zip') {
    const buf = Buffer.from(base64, 'base64');
    const tmp = ext === '.zip' ? join(UPLOADS_DIR, '.tmp-' + crypto.randomUUID() + '.zip') : null;
    try {
      if (tmp) {
        writeFileSync(tmp, buf);
        const doc = storeDaeOrZipDocument(lead, req.user, tmp, '.zip', name.trim());
        return res.json(publicDoc(doc));
      }
      const { glb } = daeToGlb(buf.toString('utf8'), null);
      return res.json(publicDoc(saveGlbDocument(lead, req.user, name.trim().replace(/\.dae$/i, '') + '.glb', glb)));
    } catch (e) {
      return res.status(e.status || 500).json({ error: e.message || 'Не удалось конвертировать файл' });
    } finally {
      if (tmp) rmSync(tmp, { force: true });
    }
  }

  const id = crypto.randomUUID();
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

// Прикрепить готовый GLB как документ заявки. DAE и ZIP не сохраняются —
// только результат конверсии для 3D-вида.
function saveGlbDocument(lead, user, glbName, glb) {
  const glbId = crypto.randomUUID();
  const glbPath = join(UPLOADS_DIR, `${glbId}.glb`);
  writeFileSync(glbPath, Buffer.from(glb));
  db.prepare(
    `INSERT INTO documents (id, company_id, lead_id, name, mime, size, stored_path, uploaded_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    glbId,
    user.company_id,
    lead.id,
    glbName,
    'model/gltf-binary',
    Buffer.byteLength(glb),
    glbPath,
    user.name,
    new Date().toISOString()
  );
  audit(user.company_id, user.name, lead.id, 'document.uploaded', glbName);
  if (lead.owner && lead.owner !== user.username) {
    notify(user.company_id, lead.owner, lead.id, `${user.name} прикрепил(а) 3D-модель «${glbName}» к заявке «${lead.title}»`);
  }
  return db.prepare('SELECT * FROM documents WHERE id = ?').get(glbId);
}

// DAE и ZIP (внутри .dae + папка textures) → только GLB.
// Текстуры берутся из папки рядом с DAE ('./textures/...'), если есть.
function storeDaeOrZipDocument(lead, user, filePath, ext, displayName) {
  const glbName = String(displayName || basename(filePath)).replace(/\.(dae|zip)$/i, '') + '.glb';
  if (ext === '.dae') {
    const { glb } = daeToGlb(readFileSync(filePath, 'utf8'), dirname(filePath));
    return saveGlbDocument(lead, user, glbName, glb);
  }
  const entries = unzipBuffer(readFileSync(filePath)).filter((e) => e.bytes && !e.name.includes('..'));
  const daeEntries = entries.filter((e) => /\.dae$/i.test(e.name));
  if (!daeEntries.length) throw { status: 400, message: 'В архиве нет файла .dae' };
  daeEntries.sort((a, b) => b.bytes.length - a.bytes.length);
  const tmpDir = join(UPLOADS_DIR, '.tmp-' + crypto.randomUUID());
  try {
    for (const e of entries) {
      const p = join(tmpDir, e.name);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, e.bytes);
    }
    const daeTmp = join(tmpDir, daeEntries[0].name);
    const { glb } = daeToGlb(readFileSync(daeTmp, 'utf8'), dirname(daeTmp));
    return saveGlbDocument(lead, user, glbName, glb);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

// Сохранить файл с диска как документ заявки. Бросает {status, message} при ошибках.
function storeDocument(lead, user, filePath) {
  filePath = String(filePath || '').trim().replace(/^"(.*)"$/, '$1');
  if (!filePath) throw { status: 400, message: 'Укажите путь к файлу' };
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    throw { status: 400, message: 'Файл не найден по этому пути' };
  }
  const ext = extname(filePath).toLowerCase();
  if (!DOC_ACCEPT.includes(ext)) {
    throw { status: 400, message: 'Допустимые форматы: PDF, Excel, Word, BIMx, GLB, DAE, ZIP' };
  }
  const size = statSync(filePath).size;
  if (size > maxDocSize(filePath)) {
    throw {
      status: 400,
      message: maxDocSize(filePath) === DOC_MAX_SIZE_BIG ? 'Файл больше 150 МБ' : 'Файл больше 2 МБ',
    };
  }

  // квота хранилища по тарифу (батч 7)
  const tar = tariffOf(db.prepare('SELECT tariff FROM companies WHERE id = ?').get(user.company_id) || {});
  const used = storageUsedBytes(user.company_id);
  if (used + size > tar.storageMb * 1024 * 1024) {
    throw { status: 400, message: `Хранилище заполнено: лимит тарифа «${tar.title}». Смените тариф в настройках.` };
  }

  // DAE и ZIP (dae + textures) — промежуточные форматы: сохраняем только GLB
  if (ext === '.dae' || ext === '.zip') return storeDaeOrZipDocument(lead, user, filePath, ext);

  const name = basename(filePath);
  const id = crypto.randomUUID();
  const storedPath = join(UPLOADS_DIR, `${id}${ext}`);
  copyFileSync(filePath, storedPath);
  const mime =
    ext === '.pdf' ? 'application/pdf'
    : ext === '.glb' ? 'model/gltf-binary'
    : ext === '.bimx' ? 'application/octet-stream'
    : ext === '.dae' ? 'model/vnd.collada+xml'
    : ext === '.xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    : ext === '.xls' ? 'application/vnd.ms-excel'
    : ext === '.docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    : 'application/msword';
  db.prepare(
    `INSERT INTO documents (id, company_id, lead_id, name, mime, size, stored_path, uploaded_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, user.company_id, lead.id, name, mime, size, storedPath, user.name, new Date().toISOString());
  audit(user.company_id, user.name, lead.id, 'document.uploaded', name);
  if (lead.owner && lead.owner !== user.username) {
    notify(user.company_id, lead.owner, lead.id, `${user.name} прикрепил(а) файл «${name}» к заявке «${lead.title}»`);
  }
  return db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
}

// Прикрепление файла по пути на диске — работает без диалога выбора файла.
app.post('/api/leads/:id/documents/by-path', auth, (req, res) => {
  const lead = db.prepare(
    'SELECT * FROM leads WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  if (!canUploadDocs(req.user)) {
    return res.status(403).json({ error: 'Загружать документы могут юрист, бухгалтер и директор' });
  }
  try {
    res.json(publicDoc(storeDocument(lead, req.user, req.body?.path)));
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Не удалось прикрепить файл' });
  }
});

// Кнопка «Прикрепить файл»: сервер открывает окно выбора файла Windows
// (поверх всех окон) и прикрепляет выбранное. Работает в любой среде,
// где браузерное <input type=file> не показывает диалог.
const PICK_SCRIPT = join(fileURLToPath(import.meta.url).replace(/[^\\/]+$/, ''), 'pick-file.ps1');
app.post('/api/pick-file', auth, (req, res) => {
  if (!canUploadDocs(req.user)) {
    return res.status(403).json({ error: 'Загружать документы могут юрист, бухгалтер и директор' });
  }
  const leadId = String(req.body?.leadId || '');
  const lead = leadId
    ? db.prepare('SELECT * FROM leads WHERE id = ? AND company_id = ?').get(leadId, req.user.company_id)
    : null;
  if (leadId && !lead) return res.status(404).json({ error: 'Заявка не найдена' });

  execFile(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', PICK_SCRIPT],
    { windowsHide: true, timeout: 10 * 60 * 1000, encoding: 'utf8' },
    (err, stdout) => {
      const filePath = String(stdout || '').trim().split('\n').filter(Boolean).pop() || '';
      if (!filePath) {
        if (err && err.killed) {
          return res.status(504).json({ error: 'Слишком долго ждали выбор файла' });
        }
        return res.status(400).json({ error: 'Файл не выбран' });
      }
      try {
        res.json(publicDoc(storeDocument(lead, req.user, filePath)));
      } catch (e) {
        res.status(e.status || 500).json({ error: e.message || 'Не удалось прикрепить файл' });
      }
    }
  );
});

app.get('/api/documents/:id/file', auth, (req, res) => {
  const doc = db.prepare(
    'SELECT * FROM documents WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!doc || !existsSync(doc.stored_path)) return res.status(404).json({ error: 'Файл не найден' });
  // GLB не скачиваются — только просмотр в 3D-виде (?embed=1)
  if (/\.glb$/i.test(doc.name) && req.query.embed !== '1')
    return res.status(403).json({ error: 'GLB скачивание запрещено — смотрите в 3D-виде' });
  res.setHeader('Content-Type', doc.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(doc.name)}`);
  res.end(readFileSync(doc.stored_path));
});

// показать/скрыть документ на портале клиента
app.patch('/api/leads/:id/documents/:docId/client-visible', auth, (req, res) => {
  const doc = db
    .prepare('SELECT * FROM documents WHERE id = ? AND company_id = ? AND lead_id = ?')
    .get(req.params.docId, req.user.company_id, req.params.id);
  if (!doc) return res.status(404).json({ error: 'Документ не найден' });
  if (!hasPerm(req, 'documents') && doc.uploaded_by !== req.user.name) {
    return res.status(403).json({ error: 'Недостаточно прав' });
  }
  db.prepare('UPDATE documents SET client_visible = ? WHERE id = ?').run(
    req.body?.visible ? 1 : 0,
    doc.id
  );
  audit(
    req.user.company_id,
    req.user.name,
    req.params.id,
    'document.client_visible',
    `${doc.name}: ${req.body?.visible ? 'показан' : 'скрыт'} клиенту`
  );
  res.json(publicDoc(db.prepare('SELECT * FROM documents WHERE id = ?').get(doc.id)));
});

app.delete('/api/leads/:id/documents/:docId', auth, (req, res) => {
  const doc = db.prepare(
    'SELECT * FROM documents WHERE id = ? AND company_id = ? AND lead_id = ?'
  ).get(req.params.docId, req.user.company_id, req.params.id);
  if (!doc) return res.status(404).json({ error: 'Документ не найден' });
  if (!hasPerm(req, 'documents') && doc.uploaded_by !== req.user.name) {
    return res.status(403).json({ error: 'Удалить может автор файла или директор' });
  }
  if (existsSync(doc.stored_path)) rmSync(doc.stored_path);
  db.prepare('DELETE FROM documents WHERE id = ?').run(doc.id);
  audit(req.user.company_id, req.user.name, doc.lead_id, 'document.removed', doc.name);
  res.json({ ok: true });
});

// ---------- фотоотчёты с объекта (роадмап 2.0, 4–6 мес.) ----------

const PHOTO_ACCEPT = ['.jpg', '.jpeg', '.png', '.webp'];
const PHOTO_MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp'
};
const PHOTO_MAX_SIZE = 5 * 1024 * 1024;

function publicPhoto(p) {
  return {
    id: p.id,
    caption: p.caption,
    author: p.author,
    createdAt: p.created_at,
    fileUrl: `/api/photos/${p.id}/file`
  };
}

app.get('/api/leads/:id/photos', auth, (req, res) => {
  const lead = db.prepare(
    'SELECT * FROM leads WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  const photos = db.prepare(
    'SELECT * FROM photo_reports WHERE lead_id = ? ORDER BY created_at DESC'
  ).all(lead.id);
  res.json(photos.map(publicPhoto));
});

app.post('/api/leads/:id/photos', auth, (req, res) => {
  const lead = db.prepare(
    'SELECT * FROM leads WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  const { caption, dataUrl, name } = req.body || {};
  if (!dataUrl) return res.status(400).json({ error: 'Фото не передано' });
  const ext = PHOTO_ACCEPT.find((e) => String(name || '').toLowerCase().endsWith(e)) || '.jpg';
  const base64 = String(dataUrl).includes(',') ? String(dataUrl).split(',')[1] : dataUrl;
  const buf = Buffer.from(base64, 'base64');
  if (buf.length > PHOTO_MAX_SIZE) return res.status(400).json({ error: 'Фото больше 5 МБ' });

  // квота хранилища по тарифу (батч 7)
  const tar = tariffOf(req.company);
  if (storageUsedBytes(req.user.company_id) + buf.length > tar.storageMb * 1024 * 1024) {
    return res.status(400).json({
      error: `Хранилище заполнено: лимит тарифа «${tar.title}». Смените тариф в настройках.`,
    });
  }

  const id = crypto.randomUUID();
  const storedPath = join(UPLOADS_DIR, `${id}${ext}`);
  writeFileSync(storedPath, buf);
  db.prepare(
    `INSERT INTO photo_reports (id, company_id, lead_id, caption, stored_path, author, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, req.user.company_id, lead.id, String(caption || '').slice(0, 300), storedPath, req.user.name, new Date().toISOString());
  audit(req.user.company_id, req.user.name, lead.id, 'photo.uploaded', String(caption || '').slice(0, 100) || name || 'фото');
  if (lead.owner && lead.owner !== req.user.username) {
    notify(req.user.company_id, lead.owner, lead.id, `${req.user.name} добавил(а) фотоотчёт по заявке «${lead.title}»`);
  }
  const photo = db.prepare('SELECT * FROM photo_reports WHERE id = ?').get(id);
  res.json(publicPhoto(photo));
});

app.get('/api/photos/:photoId/file', auth, (req, res) => {
  const photo = db.prepare(
    'SELECT * FROM photo_reports WHERE id = ? AND company_id = ?'
  ).get(req.params.photoId, req.user.company_id);
  if (!photo || !existsSync(photo.stored_path)) return res.status(404).json({ error: 'Фото не найдено' });
  const ext = extname(photo.stored_path);
  res.setHeader('Content-Type', PHOTO_MIME[ext] || 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.end(readFileSync(photo.stored_path));
});

app.delete('/api/photos/:photoId', auth, (req, res) => {
  const photo = db.prepare(
    'SELECT * FROM photo_reports WHERE id = ? AND company_id = ?'
  ).get(req.params.photoId, req.user.company_id);
  if (!photo) return res.status(404).json({ error: 'Фото не найдено' });
  if (!hasPerm(req, 'construction') && photo.author !== req.user.name) {
    return res.status(403).json({ error: 'Удалить может автор фото или директор' });
  }
  if (existsSync(photo.stored_path)) rmSync(photo.stored_path);
  db.prepare('DELETE FROM photo_reports WHERE id = ?').run(photo.id);
  audit(req.user.company_id, req.user.name, photo.lead_id, 'photo.removed', '');
  res.json({ ok: true });
});

// ---------- календарь этапов заявки (роадмап 2.0, 4–6 мес.) ----------

function publicStage(s) {
  return {
    id: s.id,
    name: s.name,
    dueDate: s.due_date,
    done: !!s.done,
    doneAt: s.done_at || null
  };
}

app.get('/api/leads/:id/stages', auth, (req, res) => {
  const lead = db.prepare(
    'SELECT * FROM leads WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  const stages = db.prepare(
    'SELECT * FROM lead_stages WHERE lead_id = ? ORDER BY due_date ASC, created_at ASC'
  ).all(lead.id);
  res.json(stages.map(publicStage));
});

app.post('/api/leads/:id/stages', auth, (req, res) => {
  const lead = db.prepare(
    'SELECT * FROM leads WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  const { name, dueDate } = req.body || {};
  if (!String(name || '').trim()) return res.status(400).json({ error: 'Укажите название этапа' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dueDate || ''))) {
    return res.status(400).json({ error: 'Укажите дату этапа (ГГГГ-ММ-ДД)' });
  }
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO lead_stages (id, company_id, lead_id, name, due_date, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, req.user.company_id, lead.id, String(name).trim().slice(0, 200), dueDate, new Date().toISOString());
  audit(req.user.company_id, req.user.name, lead.id, 'stage.added', String(name).trim());
  const stage = db.prepare('SELECT * FROM lead_stages WHERE id = ?').get(id);
  res.json(publicStage(stage));
});

app.patch('/api/stages/:stageId', auth, (req, res) => {
  const stage = db.prepare(
    'SELECT * FROM lead_stages WHERE id = ? AND company_id = ?'
  ).get(req.params.stageId, req.user.company_id);
  if (!stage) return res.status(404).json({ error: 'Этап не найден' });
  const { name, dueDate, done } = req.body || {};
  if (name !== undefined) {
    const n = String(name).trim();
    if (!n) return res.status(400).json({ error: 'Название этапа не может быть пустым' });
    db.prepare('UPDATE lead_stages SET name = ? WHERE id = ?').run(n.slice(0, 200), stage.id);
  }
  if (dueDate !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dueDate))) {
      return res.status(400).json({ error: 'Дата этапа неверна' });
    }
    db.prepare('UPDATE lead_stages SET due_date = ?, notified_key = \'\' WHERE id = ?').run(dueDate, stage.id);
  }
  if (done !== undefined) {
    db.prepare('UPDATE lead_stages SET done = ?, done_at = ? WHERE id = ?')
      .run(done ? 1 : 0, done ? new Date().toISOString() : null, stage.id);
    if (done) {
      const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(stage.lead_id);
      if (lead && lead.owner) {
        notify(req.user.company_id, lead.owner, lead.id, `Этап «${stage.name}» по заявке «${lead.title}» выполнен`);
      }
      audit(req.user.company_id, req.user.name, stage.lead_id, 'stage.done', stage.name);
    }
  }
  res.json(publicStage(db.prepare('SELECT * FROM lead_stages WHERE id = ?').get(stage.id)));
});

app.delete('/api/stages/:stageId', auth, (req, res) => {
  const stage = db.prepare(
    'SELECT * FROM lead_stages WHERE id = ? AND company_id = ?'
  ).get(req.params.stageId, req.user.company_id);
  if (!stage) return res.status(404).json({ error: 'Этап не найден' });
  db.prepare('DELETE FROM lead_stages WHERE id = ?').run(stage.id);
  audit(req.user.company_id, req.user.name, stage.lead_id, 'stage.removed', stage.name);
  res.json({ ok: true });
});

// проверка сроков этапов: раз в час + при старте; уведомление владельцу один раз в день
function scanDueStages() {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const stages = db.prepare(
      `SELECT ls.*, l.title, l.owner FROM lead_stages ls
       JOIN leads l ON l.id = ls.lead_id
       WHERE ls.done = 0 AND ls.due_date <= ?`
    ).all(today);
    for (const s of stages) {
      if (s.notified_key === today) continue;
      const overdue = s.due_date < today;
      const text = overdue
        ? `Этап «${s.name}» по заявке «${s.title}» просрочен (срок ${s.due_date.split('-').reverse().join('.')})`
        : `Сегодня срок этапа «${s.name}» по заявке «${s.title}»`;
      if (s.owner) notify(s.company_id, s.owner, s.lead_id, text);
      db.prepare('UPDATE lead_stages SET notified_key = ? WHERE id = ?').run(today, s.id);
    }
  } catch (e) {
    console.error('[stages] scan error:', e.message);
  }
}

setInterval(scanDueStages, 60 * 60 * 1000);
setTimeout(scanDueStages, 5 * 1000);

// ---------- автопакет документов (роадмап 2.0, 1–4 мес.) ----------

// CRC32 для zip-записей
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

// минимальный валидный .docx (zip без сжатия) из массива абзацев
function makeDocx(paragraphs) {
  const esc = (s) =>
    String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const body = paragraphs
    .map((p, i) =>
      `<w:p><w:r><w:rPr>${i === 0 ? '<w:b/><w:sz w:val="32"/>' : ''}</w:rPr><w:t xml:space="preserve">${esc(p)}</w:t></w:r></w:p>`
    )
    .join('');
  const files = [
    ['[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
      `</Types>`],
    ['_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
      `</Relationships>`],
    ['word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
      `<w:body>${body}</w:body></w:document>`],
  ];
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const data = Buffer.from(content, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // флаг UTF-8
    local.writeUInt16LE(0, 8); // метод store
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    locals.push(local, data);
    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

// одна кнопка — комплект документов по заявке (шаблоны .docx)
app.post('/api/leads/:id/doc-pack', auth, (req, res) => {
  const lead = db.prepare(
    'SELECT * FROM leads WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  if (!canUploadDocs(req.user)) {
    return res.status(403).json({ error: 'Пакет документов формируют юрист, бухгалтер и директор' });
  }
  const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(req.company.id);
  const date = new Date().toLocaleDateString('ru-RU');
  const line = (v) => v || '—';
  const info = [
    `Заявка: ${lead.title}`,
    `Клиент: ${line(lead.client)}`,
    `Телефон: ${line(lead.phone)}`,
    `Объект: ${line(lead.object)}`,
    `Компания: ${company?.name || ''}`,
    `Дата: ${date}`,
  ];
  const packs = [
    {
      name: 'Договор.docx',
      paragraphs: ['ДОГОВОР', `б/н от ${date}`, '', ...info, '',
        '1. Предмет договора. Исполнитель выполняет работы по объекту, указанному выше.',
        '2. Стоимость и порядок оплаты определяются приложением (смета).',
        '3. Сроки: с даты подписания до завершения работ по этапам.',
        '', 'Подписи сторон: Заказчик ____________ / Исполнитель ____________'],
    },
    {
      name: 'Смета.docx',
      paragraphs: ['СМЕТА', ...info, '',
        'Позиции сметы заполняются в модуле «Сметы и калькуляции».',
        'Итого к оплате: ____________ руб.'],
    },
    {
      name: 'Счёт на оплату.docx',
      paragraphs: ['СЧЁТ НА ОПЛАТУ', `б/н от ${date}`, ...info, '',
        'Оплатить по реквизитам компании. Назначение платежа: оплата по договору б/н.'],
    },
    {
      name: 'Акт выполненных работ.docx',
      paragraphs: ['АКТ ВЫПОЛНЕННЫХ РАБОТ', `от ${date}`, ...info, '',
        'Работы выполнены в полном объёме, претензий нет.',
        'Сдал: ____________ / Принял: ____________'],
    },
  ];
  const now = new Date().toISOString();
  let created = 0;
  const skipped = [];
  for (const p of packs) {
    const existing = db.prepare(
      'SELECT id FROM documents WHERE lead_id = ? AND name = ?'
    ).get(lead.id, p.name);
    if (existing) { skipped.push(p.name); continue; }
    const id = crypto.randomUUID();
    const buf = makeDocx(p.paragraphs);
    const storedPath = join(UPLOADS_DIR, `${id}.docx`);
    writeFileSync(storedPath, buf);
    db.prepare(
      `INSERT INTO documents (id, company_id, lead_id, name, mime, size, stored_path, uploaded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, req.company.id, lead.id, p.name,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buf.length, storedPath, req.user.name, now);
    created++;
  }
  audit(req.user.company_id, req.user.name, lead.id, 'docpack.generated',
    `создано: ${created}, пропущено: ${skipped.join(', ') || 'нет'}`);
  if (created && lead.owner && lead.owner !== req.user.username) {
    notify(req.company.id, lead.owner, lead.id,
      `Сформирован автопакет документов по заявке «${lead.title}» (${created} файл(ов))`);
  }
  res.json({ created, skipped });
});

// ---------- клиентский портал 2.0 (роадмап) ----------

// клиентские стадии для прогресса в портале
const PORTAL_STAGES = [
  { id: 'accept', label: 'Заявка принята', statuses: ['new'] },
  { id: 'work', label: 'Работаем', statuses: ['work', 'legal', 'quote', 'contract', 'accounting'] },
  { id: 'construction', label: 'Строительство', statuses: ['construction'] },
  { id: 'done', label: 'Готово', statuses: ['done'] },
];

const portalStageIndex = (status) => {
  if (status === 'lost') return -1;
  const i = PORTAL_STAGES.findIndex((s) => s.statuses.includes(status));
  return i;
};

const getPortal = (token) => {
  const link = db.prepare('SELECT * FROM portal_links WHERE token = ?').get(token);
  if (!link) return null;
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(link.lead_id);
  const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(link.company_id);
  if (!lead || !company) return null;
  return { link, lead, company };
};

const publicPortalMessage = (m) => ({
  id: m.id,
  fromMe: m.sender !== 'client',
  senderName: m.sender === 'client' ? 'Вы' : m.sender_name || 'Менеджер',
  text: m.text,
  createdAt: m.created_at,
});

// публичная страница портала: статус, чат, подпись, оплата
app.get('/api/portal/:token', (req, res) => {
  const ctx = getPortal(req.params.token);
  if (!ctx) return res.status(404).json({ error: 'Ссылка недействительна или устарела' });
  const { link, lead, company } = ctx;
  const owner = db.prepare(
    'SELECT name FROM users WHERE company_id = ? AND username = ?'
  ).get(lead.company_id, lead.owner);
  const messages = db.prepare(
    'SELECT * FROM portal_messages WHERE lead_id = ? ORDER BY created_at'
  ).all(lead.id);
  const signature = db.prepare(
    'SELECT * FROM portal_signatures WHERE lead_id = ? ORDER BY created_at DESC LIMIT 1'
  ).get(lead.id);
  const payments = db.prepare(
    'SELECT * FROM portal_payments WHERE lead_id = ? ORDER BY created_at'
  ).all(lead.id);
  const stageIndex = portalStageIndex(lead.status);
  // клиент видит только документы, отмеченные менеджером
  const docs = db
    .prepare('SELECT * FROM documents WHERE lead_id = ? AND client_visible = 1 ORDER BY created_at')
    .all(lead.id);
  res.json({
    company: company.name,
    lead: {
      title: lead.title, client: lead.client, object: lead.object,
      status: lead.status, comment: lead.comment,
    },
    managerName: owner ? owner.name : 'Ваш менеджер',
    stageIndex,
    stages: PORTAL_STAGES.map((s) => s.label),
    isLost: lead.status === 'lost',
    messages: messages.map(publicPortalMessage),
    signature: signature ? { name: signature.signer_name, at: signature.created_at } : null,
    payments: payments.map((p) => ({ amount: p.amount, method: p.method, status: p.status, at: p.created_at })),
    documents: docs.map(publicDoc),
  });
});

// Файл заявки из портала клиента: схемы (pdf), BIMx-прогулка, 3D-модель.
// Доступ по токену портала, без входа в CRM.
app.get('/api/portal/:token/files/:docId', (req, res) => {
  const ctx = getPortal(req.params.token);
  if (!ctx) return res.status(404).json({ error: 'Ссылка недействительна' });
  const doc = db
    .prepare('SELECT * FROM documents WHERE id = ? AND lead_id = ?')
    .get(req.params.docId, ctx.lead.id);
  if (!doc || !existsSync(doc.stored_path) || !doc.client_visible) {
    return res.status(404).json({ error: 'Файл не найден' });
  }
  // GLB не скачиваются — только просмотр в 3D-виде (?embed=1)
  if (/\.glb$/i.test(doc.name) && req.query.embed !== '1')
    return res.status(403).json({ error: 'GLB скачивание запрещено — смотрите в 3D-виде' });
  res.setHeader('Content-Type', doc.mime || 'application/octet-stream');
  res.setHeader(
    'Content-Disposition',
    `inline; filename*=UTF-8''${encodeURIComponent(doc.name)}`
  );
  res.sendFile(doc.stored_path);
});

// клиент пишет в чат
app.post('/api/portal/:token/messages', (req, res) => {
  const ctx = getPortal(req.params.token);
  if (!ctx) return res.status(404).json({ error: 'Ссылка недействительна' });
  const text = String((req.body || {}).text || '').trim();
  if (!text) return res.status(400).json({ error: 'Пустое сообщение' });
  const { lead } = ctx;
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO portal_messages (id, company_id, lead_id, sender, sender_name, text, is_read, created_at)
     VALUES (?, ?, ?, 'client', '', ?, 0, ?)`
  ).run(id, lead.company_id, lead.id, text.slice(0, 2000), now);
  if (lead.owner) {
    notify(lead.company_id, lead.owner, lead.id,
      `Сообщение от клиента по заявке «${lead.title}»`);
  }
  res.json({ ok: true, message: publicPortalMessage({ id, sender: 'client', sender_name: '', text, created_at: now }) });
});

// онлайн-подпись (демо)
app.post('/api/portal/:token/sign', (req, res) => {
  const ctx = getPortal(req.params.token);
  if (!ctx) return res.status(404).json({ error: 'Ссылка недействительна' });
  const name = String((req.body || {}).name || '').trim();
  if (!name) return res.status(400).json({ error: 'Укажите имя и фамилию' });
  const { lead } = ctx;
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO portal_signatures (id, lead_id, signer_name, created_at) VALUES (?, ?, ?, ?)'
  ).run(crypto.randomUUID(), lead.id, name.slice(0, 200), now);
  audit(lead.company_id, name, lead.id, 'portal.signed', 'Онлайн-подпись (демо)');
  if (lead.owner) {
    notify(lead.company_id, lead.owner, lead.id,
      `Клиент (${name}) подписал документы онлайн по заявке «${lead.title}»`);
  }
  res.json({ ok: true, signature: { name, at: now } });
});

// оплата СБП (демо)
app.post('/api/portal/:token/pay', (req, res) => {
  const ctx = getPortal(req.params.token);
  if (!ctx) return res.status(404).json({ error: 'Ссылка недействительна' });
  const amount = Math.max(0, Math.round(Number((req.body || {}).amount) || 0));
  if (!amount) return res.status(400).json({ error: 'Укажите сумму' });
  const { lead } = ctx;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO portal_payments (id, lead_id, amount, method, status, created_at)
     VALUES (?, ?, ?, 'sbp', 'paid', ?)`
  ).run(crypto.randomUUID(), lead.id, amount, now);
  audit(lead.company_id, 'Клиент', lead.id, 'portal.paid', `Оплата СБП (демо): ${amount} ₽`);
  if (lead.owner) {
    notify(lead.company_id, lead.owner, lead.id,
      `Клиент оплатил ${amount.toLocaleString('ru-RU')} ₽ по заявке «${lead.title}» (СБП, демо)`);
  }
  res.json({ ok: true, amount });
});

// менеджер: создать/получить ссылку портала
app.post('/api/leads/:id/portal', auth, (req, res) => {
  const lead = db.prepare(
    'SELECT * FROM leads WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  let link = db.prepare(
    'SELECT * FROM portal_links WHERE lead_id = ?'
  ).get(lead.id);
  if (!link) {
    link = {
      id: crypto.randomUUID(), token: crypto.randomUUID().replace(/-/g, ''),
      created_at: new Date().toISOString(),
    };
    db.prepare(
      'INSERT INTO portal_links (id, company_id, lead_id, token, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(link.id, req.company.id, lead.id, link.token, link.created_at);
  }
  res.json({ token: link.token });
});

// менеджер: список незапрочитанных сообщений клиентов
app.get('/api/portal-unread', auth, (req, res) => {
  const rows = db.prepare(
    `SELECT lead_id, COUNT(*) AS cnt FROM portal_messages
     WHERE company_id = ? AND sender = 'client' AND is_read = 0
     GROUP BY lead_id`
  ).all(req.company.id);
  res.json(rows.map((r) => ({ leadId: r.lead_id, count: r.cnt })));
});

// менеджер: чат с клиентом по заявке
app.get('/api/leads/:id/portal/messages', auth, (req, res) => {
  const lead = db.prepare(
    'SELECT * FROM leads WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  db.prepare(
    `UPDATE portal_messages SET is_read = 1
     WHERE lead_id = ? AND sender = 'client' AND is_read = 0`
  ).run(lead.id);
  const messages = db.prepare(
    'SELECT * FROM portal_messages WHERE lead_id = ? ORDER BY created_at'
  ).all(lead.id);
  res.json(messages.map(publicPortalMessage));
});

// менеджер: ответ клиенту
app.post('/api/leads/:id/portal/messages', auth, (req, res) => {
  const lead = db.prepare(
    'SELECT * FROM leads WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  const text = String((req.body || {}).text || '').trim();
  if (!text) return res.status(400).json({ error: 'Пустое сообщение' });
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO portal_messages (id, company_id, lead_id, sender, sender_name, text, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(id, req.company.id, lead.id, req.user.username, req.user.name, text.slice(0, 2000), now);
  const link = db.prepare('SELECT token FROM portal_links WHERE lead_id = ?').get(lead.id);
  if (link) fireWebhooks(req.company.id, 'portal.message', { leadId: lead.id, from: 'manager' });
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

// ---------- обсуждение внутри заявки (этап 1 роадмапа) ----------
app.get('/api/leads/:id/comments', auth, (req, res) => {
  const lead = db.prepare(
    'SELECT * FROM leads WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  const rows = db.prepare(
    'SELECT * FROM lead_comments WHERE lead_id = ? ORDER BY created_at'
  ).all(lead.id);
  res.json(rows.map((c) => ({
    id: c.id, userName: c.user_name, text: c.text, createdAt: c.created_at,
  })));
});

app.post('/api/leads/:id/comments', auth, (req, res) => {
  const lead = db.prepare(
    'SELECT * FROM leads WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.user.company_id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  const { text } = req.body || {};
  if (!String(text || '').trim()) {
    return res.status(400).json({ error: 'Комментарий пустой' });
  }
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO lead_comments (id, company_id, lead_id, user_name, text, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, req.user.company_id, lead.id, req.user.name, String(text).trim(), new Date().toISOString());
  audit(req.user.company_id, req.user.name, lead.id, 'lead.comment', String(text).trim().slice(0, 200));
  // уведомить владельца и директоров, кроме автора комментария
  const targets = new Set([lead.owner]);
  for (const u of db.prepare(
    `SELECT username FROM users WHERE company_id = ? AND role = 'director'`
  ).all(req.user.company_id)) targets.add(u.username);
  for (const t of targets) {
    if (t !== req.user.username) {
      notify(req.user.company_id, t, lead.id, `${req.user.name} прокомментировал(а) заявку «${lead.title}»`);
    }
  }
  res.json({ id, userName: req.user.name, text: String(text).trim(), createdAt: new Date().toISOString() });
});

// ---------- уведомления (этап 1 роадмапа) ----------
function notify(companyId, username, leadId, text) {
  if (!username) return;
  db.prepare(
    `INSERT INTO notifications (id, company_id, user_username, lead_id, text, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), companyId, username, leadId || null, text, new Date().toISOString());
  // push на Android-устройства (если настроен Firebase — см. ниже)
  sendFcmPush(companyId, username, 'СтройCRM', text).catch(() => {});
}

// ---------- push-уведомления (мобильное приложение) ----------
// Токены устройств регистрирует приложение (POST /api/push/register).
// Отправка через FCM HTTP v1: если рядом лежит fcm-service-account.json
// (ключ сервис-аккаунта Firebase), push уходит устройствам; без него
// приложение получает события опросом /api/notifications и показывает
// локальные уведомления.
let fcmTokenCache = { token: '', exp: 0 };

function loadFcmConfig() {
  const p = join(__dirname, 'fcm-service-account.json');
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

async function getFcmAccessToken(cfg) {
  if (fcmTokenCache.token && Date.now() < fcmTokenCache.exp) return fcmTokenCache.token;
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claim = Buffer.from(
    JSON.stringify({
      iss: cfg.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    })
  ).toString('base64url');
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  const sig = signer.sign(cfg.private_key, 'base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claim}.${sig}`,
    }),
  });
  const data = await res.json();
  if (!data.access_token) throw new Error('FCM: не удалось получить access_token');
  fcmTokenCache = {
    token: data.access_token,
    exp: (now + (data.expires_in || 3600) - 60) * 1000,
  };
  return fcmTokenCache.token;
}

async function sendFcmPush(companyId, username, title, body) {
  const cfg = loadFcmConfig();
  if (!cfg || !cfg.project_id) return;
  const tokens = db
    .prepare(
      `SELECT token FROM device_tokens WHERE company_id = ? AND user_username = ?`
    )
    .all(companyId, username);
  if (!tokens.length) return;
  const accessToken = await getFcmAccessToken(cfg);
  for (const { token } of tokens) {
    await fetch(
      `https://fcm.googleapis.com/v1/projects/${cfg.project_id}/messages:send`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token,
            notification: { title, body },
            android: { priority: 'high' },
          },
        }),
      }
    ).catch(() => {});
  }
}

app.post('/api/push/register', auth, (req, res) => {
  const { token } = req.body || {};
  if (!token || typeof token !== 'string') {
    return res.status(400).json({ error: 'Не передан токен устройства' });
  }
  db.prepare(
    `INSERT INTO device_tokens (id, company_id, user_username, token, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (user_username, token) DO UPDATE SET created_at = excluded.created_at`
  ).run(
    crypto.randomUUID(),
    req.user.company_id,
    req.user.username,
    token.slice(0, 512),
    new Date().toISOString()
  );
  res.json({ ok: true });
});

app.delete('/api/push/register', auth, (req, res) => {
  const { token } = req.body || {};
  if (token) {
    db.prepare(`DELETE FROM device_tokens WHERE user_username = ? AND token = ?`).run(
      req.user.username,
      String(token)
    );
  } else {
    db.prepare(`DELETE FROM device_tokens WHERE user_username = ?`).run(req.user.username);
  }
  res.json({ ok: true });
});

// ---------- статистика для дашборда директора (этап 1 роадмапа) ----------

app.get('/api/notifications', auth, (req, res) => {
  const rows = db.prepare(
    `SELECT * FROM notifications
     WHERE company_id = ? AND user_username = ?
     ORDER BY created_at DESC LIMIT 50`
  ).all(req.user.company_id, req.user.username);
  res.json(rows.map((n) => ({
    id: n.id, leadId: n.lead_id, text: n.text,
    read: !!n.is_read, createdAt: n.created_at,
  })));
});

app.post('/api/notifications/read', auth, (req, res) => {
  const { ids } = req.body || {};
  if (Array.isArray(ids) && ids.length) {
    const stmt = db.prepare(
      `UPDATE notifications SET is_read = 1
       WHERE company_id = ? AND user_username = ? AND id = ?`
    );
    for (const id of ids) stmt.run(req.user.company_id, req.user.username, String(id));
  } else {
    db.prepare(
      `UPDATE notifications SET is_read = 1 WHERE company_id = ? AND user_username = ?`
    ).run(req.user.company_id, req.user.username);
  }
  res.json({ ok: true });
});

// ---------- статистика для дашборда директора (этап 1 роадмапа) ----------
app.get('/api/stats', auth, (req, res) => {
  if (req.user.role !== 'director' && !canAccess(req.user, req.company, 'sales')) {
    return res.status(403).json({ error: 'Статистика доступна директору' });
  }
  const cid = req.user.company_id;

  const byStatus = db.prepare(
    'SELECT status, COUNT(*) AS n FROM leads WHERE company_id = ? GROUP BY status'
  ).all(cid);

  const deptLoad = db.prepare(
    `SELECT u.name AS dept, COUNT(l.id) AS n
     FROM leads l
     LEFT JOIN users u ON u.company_id = l.company_id
     WHERE l.company_id = ? AND l.status IN ('legal','quote','contract','accounting','construction')
     GROUP BY l.status`
  ).all(cid);

  const managerLoad = db.prepare(
    `SELECT u.name, COUNT(l.id) AS n
     FROM leads l
     JOIN users u ON u.company_id = l.company_id AND u.username = l.owner
     WHERE l.company_id = ?
     GROUP BY l.owner ORDER BY n DESC`
  ).all(cid);

  // средний цикл закрытых заявок (дни)
  const doneRow = db.prepare(
    `SELECT AVG((julianday(updated_at) - julianday(created_at))) AS avg_days
     FROM leads WHERE company_id = ? AND status = 'done'`
  ).get(cid);

  res.json({
    byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r.n])),
    deptLoad: deptLoad.map((r) => ({ dept: r.dept, n: r.n })),
    managerLoad: managerLoad.map((r) => ({ name: r.name, n: r.n })),
    avgCycleDays: doneRow?.avg_days != null ? Math.round(doneRow.avg_days * 10) / 10 : null,
    total: byStatus.reduce((s, r) => s + r.n, 0),
  });
});

// ---------- BI-аналитика (роадмап 2.0, батч 5) ----------

// этапы воронки в порядке движения заявки
const BI_FUNNEL = [
  ['new', 'Новые'],
  ['work', 'В работе'],
  ['quote', 'Смета отправлена'],
  ['contract', 'Договор отправлен'],
  ['legal', 'У юриста'],
  ['accounting', 'У бухгалтера'],
  ['construction', 'Строительство'],
  ['done', 'Выиграны'],
];

const fmtRub = (n) => Math.round(Number(n) || 0).toLocaleString('ru-RU') + ' ₽';

// выручка: утверждённые сметы в разрезе заявок и объектов
const revenueByLead = () => {
  const rows = db.prepare(
    `SELECT lead_id, SUM((SELECT COALESCE(SUM(qty * price), 0) FROM estimate_items WHERE estimate_id = e.id)) AS total
     FROM estimates e WHERE status = 'approved' AND lead_id IS NOT NULL GROUP BY lead_id`
  ).all();
  return new Map(rows.map((r) => [r.lead_id, r.total || 0]));
};

const revenueByObject = (cid) => {
  const rows = db.prepare(
    `SELECT COALESCE(NULLIF(e.object, ''), l.object, 'Без объекта') AS obj,
            SUM((SELECT COALESCE(SUM(qty * price), 0) FROM estimate_items WHERE estimate_id = e.id)) AS total
     FROM estimates e LEFT JOIN leads l ON l.id = e.lead_id
     WHERE e.company_id = ? AND e.status = 'approved'
     GROUP BY obj`
  ).all(cid);
  return new Map(rows.map((r) => [r.obj, r.total || 0]));
};

const expensesByObject = (cid) => {
  const rows = db.prepare(
    `SELECT COALESCE(NULLIF(object, ''), 'Без объекта') AS obj, SUM(amount) AS total
     FROM purchases WHERE company_id = ? GROUP BY obj`
  ).all(cid);
  return new Map(rows.map((r) => [r.obj, r.total || 0]));
};

app.get('/api/bi/overview', auth, (req, res) => {
  if (!hasPerm(req, 'analytics')) return res.status(403).json({ error: 'Аналитика доступна директору или роли с правом «Аналитика»' });
  const cid = req.user.company_id;

  const counts = Object.fromEntries(
    db.prepare('SELECT status, COUNT(*) AS n FROM leads WHERE company_id = ? GROUP BY status')
      .all(cid).map((r) => [r.status, r.n])
  );

  // воронка: заявки, дошедшие до этапа или дальше (lost исключены)
  const lost = counts.lost || 0;
  let cum = 0;
  const funnel = BI_FUNNEL.map(([id, label], i) => {
    // число заявок на этапе i и далее (по порядку)
    let reached = 0;
    for (let k = i; k < BI_FUNNEL.length; k++) reached += counts[BI_FUNNEL[k][0]] || 0;
    cum = reached;
    return { id, label, count: reached };
  });
  for (let i = 0; i < funnel.length; i++) {
    funnel[i].conversion = i === 0 ? null : funnel[i - 1].count ? Math.round((funnel[i].count / funnel[i - 1].count) * 100) : null;
  }

  // P&L по объектам: выручка (утверждённые сметы) минус закупки
  const rev = revenueByObject(cid);
  const exp = expensesByObject(cid);
  const objects = new Set([...rev.keys(), ...exp.keys()]);
  const pnl = [...objects].map((obj) => {
    const revenue = rev.get(obj) || 0;
    const expenses = exp.get(obj) || 0;
    return { object: obj, revenue, expenses, profit: revenue - expenses };
  }).sort((a, b) => b.profit - a.profit);

  // менеджеры: заявки, выигранные, выручка
  const mgrRows = db.prepare(
    `SELECT u.name, COUNT(l.id) AS total,
            SUM(CASE WHEN l.status = 'done' THEN 1 ELSE 0 END) AS done,
            COALESCE(SUM((SELECT COALESCE(SUM(i.qty * i.price), 0) FROM estimates e2
                          JOIN estimate_items i ON i.estimate_id = e2.id
                          WHERE e2.lead_id = l.id AND e2.status = 'approved')), 0) AS revenue
     FROM users u LEFT JOIN leads l ON l.company_id = u.company_id AND l.owner = u.username
     WHERE u.company_id = ? AND u.role = 'sales'
     GROUP BY u.username ORDER BY revenue DESC`
  ).all(cid);

  // динамика за 6 месяцев
  const months = [];
  const nowD = new Date();
  for (let m = 5; m >= 0; m--) {
    const d = new Date(nowD.getFullYear(), nowD.getMonth() - m, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const created = db.prepare(
      "SELECT COUNT(*) AS n FROM leads WHERE company_id = ? AND substr(created_at, 1, 7) = ?"
    ).get(cid, key).n;
    const doneN = db.prepare(
      "SELECT COUNT(*) AS n FROM leads WHERE company_id = ? AND status = 'done' AND substr(updated_at, 1, 7) = ?"
    ).get(cid, key).n;
    months.push({ month: key, created, done: doneN });
  }

  res.json({
    funnel,
    lost,
    total: Object.values(counts).reduce((s, n) => s + n, 0),
    pnl,
    managers: mgrRows.map((r) => ({ name: r.name, total: r.total || 0, done: r.done || 0, revenue: r.revenue || 0 })),
    months,
    revenueFmt: true,
  });
});

// drill-down: заявки этапа воронки с суммами
app.get('/api/bi/drill', auth, (req, res) => {
  if (!hasPerm(req, 'analytics')) return res.status(403).json({ error: 'Аналитика доступна директору или роли с правом «Аналитика»' });
  const status = String(req.query.status || '');
  if (!BI_FUNNEL.some(([id]) => id === status) && status !== 'lost') {
    return res.status(400).json({ error: 'Неизвестный этап' });
  }
  const rev = revenueByLead();
  const rows = db.prepare(
    `SELECT l.id, l.title, l.client, l.object, l.owner, u.name AS ownerName, l.status, l.created_at
     FROM leads l LEFT JOIN users u ON u.company_id = l.company_id AND u.username = l.owner
     WHERE l.company_id = ? AND l.status = ? ORDER BY l.created_at DESC LIMIT 200`
  ).all(req.user.company_id, status);
  res.json(rows.map((r) => ({
    id: r.id, title: r.title, client: r.client, object: r.object,
    ownerName: r.ownerName || r.owner, amount: rev.get(r.id) || 0,
    createdAt: r.created_at,
  })));
});

// прогноз сроков: средний цикл выигранных заявок + риск по дедлайну (батч 6)
app.get('/api/bi/forecast', auth, (req, res) => {
  if (!hasPerm(req, 'analytics')) return res.status(403).json({ error: 'Прогноз доступен директору или роли с правом «Аналитика»' });
  const cid = req.user.company_id;

  const avg = db.prepare(
    `SELECT AVG(julianday(updated_at) - julianday(created_at)) AS days
     FROM leads WHERE company_id = ? AND status = 'done'`
  ).get(cid);
  const avgDays = avg && avg.days != null ? Math.max(1, Math.round(avg.days)) : null;

  const rows = db.prepare(
    `SELECT id, title, client, owner, status, created_at, deadline
     FROM leads WHERE company_id = ? AND status NOT IN ('done', 'lost')
     ORDER BY created_at`
  ).all(cid);

  const today = new Date().toISOString().slice(0, 10);
  const rows2 = rows.map((r) => {
    let forecast = null;
    if (avgDays != null) {
      const d = new Date(new Date(r.created_at).getTime() + avgDays * 86400000);
      forecast = d.toISOString().slice(0, 10);
    }
    let risk = 'ok';
    if (forecast) {
      if (r.deadline && forecast > String(r.deadline).slice(0, 10)) risk = 'deadline_risk';
      else if (forecast < today) risk = 'overdue';
    }
    return {
      id: r.id, title: r.title, client: r.client, owner: r.owner,
      status: r.status, createdAt: r.created_at, deadline: r.deadline || null,
      forecastDate: forecast, risk,
    };
  });

  res.json({ avgCycleDays: avgDays, basedOnDone: rows.length, rows: rows2 });
});

// отчёт директору за месяц в .docx
app.post('/api/bi/report', auth, (req, res) => {
  if (!hasPerm(req, 'analytics')) return res.status(403).json({ error: 'Отчёт доступен директору или роли с правом «Аналитика»' });
  const cid = req.user.company_id;
  const month = /^\d{4}-\d{2}$/.test(String(req.body?.month || ''))
    ? req.body.month
    : new Date().toISOString().slice(0, 7);
  const company = req.company || db.prepare('SELECT name FROM companies WHERE id = ?').get(cid);

  const created = db.prepare(
    "SELECT COUNT(*) AS n FROM leads WHERE company_id = ? AND substr(created_at, 1, 7) = ?"
  ).get(cid, month).n;
  const doneN = db.prepare(
    "SELECT COUNT(*) AS n FROM leads WHERE company_id = ? AND status = 'done' AND substr(updated_at, 1, 7) = ?"
  ).get(cid, month).n;
  const lostN = db.prepare(
    "SELECT COUNT(*) AS n FROM leads WHERE company_id = ? AND status = 'lost' AND substr(updated_at, 1, 7) = ?"
  ).get(cid, month).n;
  const revRow = db.prepare(
    `SELECT COALESCE(SUM((SELECT COALESCE(SUM(qty*price),0) FROM estimate_items WHERE estimate_id = e.id)), 0) AS total
     FROM estimates e WHERE e.company_id = ? AND e.status = 'approved' AND substr(e.updated_at, 1, 7) = ?`
  ).get(cid, month);
  const expRow = db.prepare(
    'SELECT COALESCE(SUM(amount), 0) AS total FROM purchases WHERE company_id = ? AND substr(updated_at, 1, 7) = ?'
  ).get(cid, month);
  const topMgr = db.prepare(
    `SELECT u.name, COUNT(l.id) AS n
     FROM users u JOIN leads l ON l.company_id = u.company_id AND l.owner = u.username
     WHERE u.company_id = ? AND u.role = 'sales' AND l.status = 'done'
       AND substr(l.updated_at, 1, 7) = ?
     GROUP BY u.username ORDER BY n DESC LIMIT 3`
  ).all(cid, month);

  const mLabel = month.split('-').reverse().join('.');
  const lines = [
    `Отчёт директору «${company?.name || 'Компания'}» за ${mLabel}`,
    `Новых заявок: ${created}. Выиграно в этом месяце: ${doneN}. Проиграно: ${lostN}.`,
    `Выручка (утверждённые сметы за месяц): ${fmtRub(revRow?.total)}. Закупки за месяц: ${fmtRub(expRow?.total)}.`,
    `Прибыль месяца: ${fmtRub((revRow?.total || 0) - (expRow?.total || 0))}.`,
    topMgr.length
      ? `Лучшие менеджеры месяца: ${topMgr.map((t) => `${t.name} (${t.n} выигранных)`).join(', ')}.`
      : 'В этом месяце выигранных заявок нет — менеджеры не показывают результат.',
    'Отчёт сформирован СтройCRM автоматически.',
  ];
  const buf = makeDocx(lines);
  audit(cid, req.user.name, null, 'bi.report', `отчёт за ${month}`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''report-${month}.docx`);
  res.end(buf);
});

// ---------- сметы и калькуляции ----------
// сметами пользуются те, у кого разрешение «сметы» (бухгалтерия, директор,
// продавцы, снабжение — или своя роль с таким разрешением)
const canEstimates = (user) => (user.perms || []).includes('estimates');

const ESTIMATE_FORBIDDEN = 'Сметы ведёт бухгалтерия или директор';

const publicEstimate = (e) => ({
  id: e.id, title: e.title, client: e.client, object: e.object,
  leadId: e.lead_id, leadTitle: e.lead_title || '',
  status: e.status, createdBy: e.created_by,
  itemCount: e.item_count || 0, total: e.total || 0,
  createdAt: e.created_at, updatedAt: e.updated_at,
});

const ESTIMATE_SELECT = `
  SELECT e.*,
    (SELECT COUNT(*) FROM estimate_items i WHERE i.estimate_id = e.id) AS item_count,
    (SELECT COALESCE(SUM(i.qty * i.price), 0) FROM estimate_items i WHERE i.estimate_id = e.id) AS total,
    (SELECT l.title FROM leads l WHERE l.id = e.lead_id) AS lead_title
  FROM estimates e
`;

function cleanEstimateItems(arr) {
  if (!Array.isArray(arr)) return null;
  return arr
    .filter((i) => i && String(i.name || '').trim())
    .map((i, idx) => ({
      name: String(i.name).trim(),
      unit: String(i.unit || 'шт.').trim() || 'шт.',
      qty: Number(i.qty) || 0,
      price: Number(i.price) || 0,
      sort: idx,
    }));
}

function insertEstimateItems(estimateId, items) {
  const ins = db.prepare(
    'INSERT INTO estimate_items (id, estimate_id, name, unit, qty, price, sort) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  for (const i of items) {
    ins.run(crypto.randomUUID(), estimateId, i.name, i.unit, i.qty, i.price, i.sort);
  }
}

app.get('/api/estimates', auth, (req, res) => {
  if (!canEstimates(req.user)) return res.status(403).json({ error: ESTIMATE_FORBIDDEN });
  const rows = db
    .prepare(`${ESTIMATE_SELECT} WHERE e.company_id = ? ORDER BY e.created_at DESC`)
    .all(req.user.company_id);
  res.json(rows.map(publicEstimate));
});

app.get('/api/estimates/:id', auth, (req, res) => {
  if (!canEstimates(req.user)) return res.status(403).json({ error: ESTIMATE_FORBIDDEN });
  const e = db
    .prepare(`${ESTIMATE_SELECT} WHERE e.id = ? AND e.company_id = ?`)
    .get(req.params.id, req.user.company_id);
  if (!e) return res.status(404).json({ error: 'Смета не найдена' });
  const items = db
    .prepare('SELECT id, name, unit, qty, price FROM estimate_items WHERE estimate_id = ? ORDER BY sort')
    .all(e.id);
  res.json({ ...publicEstimate(e), items });
});

app.post('/api/estimates', auth, (req, res) => {
  if (!canEstimates(req.user)) return res.status(403).json({ error: ESTIMATE_FORBIDDEN });
  const b = req.body || {};
  if (!String(b.title || '').trim()) return res.status(400).json({ error: 'Укажите название сметы' });
  const items = cleanEstimateItems(b.items);
  if (!items || !items.length) return res.status(400).json({ error: 'Добавьте хотя бы одну позицию сметы' });

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO estimates (id, company_id, title, client, object, lead_id, status, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`
  ).run(id, req.user.company_id, String(b.title).trim(), b.client || '', b.object || '', b.leadId || null, req.user.name, now, now);
  insertEstimateItems(id, items);
  audit(req.user.company_id, req.user.name, b.leadId || null, 'estimate.created', String(b.title).trim());

  const created = db.prepare(`${ESTIMATE_SELECT} WHERE e.id = ?`).get(id);
  res.json(publicEstimate(created));
});

app.patch('/api/estimates/:id', auth, (req, res) => {
  if (!canEstimates(req.user)) return res.status(403).json({ error: ESTIMATE_FORBIDDEN });
  const e = db
    .prepare('SELECT * FROM estimates WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.user.company_id);
  if (!e) return res.status(404).json({ error: 'Смета не найдена' });
  const b = req.body || {};
  const now = new Date().toISOString();

  const sets = [];
  const vals = [];
  if (b.title !== undefined) { sets.push('title = ?'); vals.push(String(b.title).trim() || e.title); }
  if (b.client !== undefined) { sets.push('client = ?'); vals.push(b.client || ''); }
  if (b.object !== undefined) { sets.push('object = ?'); vals.push(b.object || ''); }
  if (b.leadId !== undefined) {
    sets.push('lead_id = ?');
    vals.push(validLeadId(req.user.company_id, b.leadId));
  }
  if (b.status !== undefined && ['draft', 'sent', 'approved', 'rejected'].includes(b.status)) {
    sets.push('status = ?');
    vals.push(b.status);
    audit(req.user.company_id, req.user.name, e.lead_id, 'estimate.status', `${e.id}: ${b.status}`);
  }

  const items = cleanEstimateItems(b.items);
  if (items && items.length) {
    db.prepare('DELETE FROM estimate_items WHERE estimate_id = ?').run(e.id);
    insertEstimateItems(e.id, items);
  }

  if (sets.length) {
    sets.push('updated_at = ?');
    vals.push(now);
    db.prepare(`UPDATE estimates SET ${sets.join(', ')} WHERE id = ?`).run(...vals, e.id);
  }
  const updated = db.prepare(`${ESTIMATE_SELECT} WHERE e.id = ?`).get(e.id);
  res.json(publicEstimate(updated));
});

// план закупок по смете: каждая позиция → заявка на закупку (роадмап 2.0, батч 6)
app.post('/api/estimates/:id/purchase-plan', auth, (req, res) => {
  if (!canEstimates(req.user) && !canPurchases(req.user)) {
    return res.status(403).json({ error: 'План закупок доступен сметчикам и снабжению' });
  }
  const e = db
    .prepare('SELECT * FROM estimates WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.user.company_id);
  if (!e) return res.status(404).json({ error: 'Смета не найдена' });
  const items = db
    .prepare('SELECT * FROM estimate_items WHERE estimate_id = ? ORDER BY sort, id')
    .all(e.id);
  if (!items.length) return res.status(400).json({ error: 'В смете нет позиций' });

  const now = new Date().toISOString();
  const created = [];
  const ins = db.prepare(
    `INSERT INTO purchases (id, company_id, title, supplier, qty, needed_date, status, object, comment, amount, lead_id, created_by, created_at, updated_at)
     VALUES (?, ?, ?, '', ?, ?, 'needed', ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const it of items) {
    const id = crypto.randomUUID();
    ins.run(
      id, e.company_id, it.name, `${it.qty} ${it.unit}`.trim(), '',
      e.object || '', `План закупок по смете «${e.title}»`,
      Math.round((it.qty || 0) * (it.price || 0) * 100) / 100,
      e.lead_id || null, req.user.name, now, now
    );
    created.push(id);
  }
  audit(req.user.company_id, req.user.name, e.lead_id, 'estimate.purchase_plan', `«${e.title}»: ${created.length} поз.`);
  res.json({ ok: true, created: created.length });
});

app.delete('/api/estimates/:id', auth, (req, res) => {
  if (!canEstimates(req.user)) return res.status(403).json({ error: ESTIMATE_FORBIDDEN });
  const e = db
    .prepare('SELECT * FROM estimates WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.user.company_id);
  if (!e) return res.status(404).json({ error: 'Смета не найдена' });
  db.prepare('DELETE FROM estimates WHERE id = ?').run(e.id);
  audit(req.user.company_id, req.user.name, e.lead_id, 'estimate.deleted', e.title);
  res.json({ ok: true });
});

// ---------- закупки и поставки ----------
const canPurchases = (user) => (user.perms || []).includes('purchases');
const PURCHASE_FORBIDDEN = 'Закупки ведут строители или директор';

const publicPurchase = (p) => ({
  id: p.id, title: p.title, supplier: p.supplier, qty: p.qty,
  neededDate: p.needed_date, status: p.status, object: p.object,
  amount: p.amount || 0,
  comment: p.comment, createdBy: p.created_by,
  leadId: p.lead_id || null, leadTitle: p.lead_title || '',
  createdAt: p.created_at, updatedAt: p.updated_at,
});

app.get('/api/purchases', auth, (req, res) => {
  if (!canPurchases(req.user)) return res.status(403).json({ error: PURCHASE_FORBIDDEN });
  const rows = db
    .prepare(
      `SELECT p.*, l.title AS lead_title
         FROM purchases p
         LEFT JOIN leads l ON l.id = p.lead_id
        WHERE p.company_id = ?
        ORDER BY p.needed_date, p.created_at DESC`
    )
    .all(req.user.company_id);
  res.json(rows.map(publicPurchase));
});

app.post('/api/purchases', auth, (req, res) => {
  if (!canPurchases(req.user)) return res.status(403).json({ error: PURCHASE_FORBIDDEN });
  const b = req.body || {};
  if (!String(b.title || '').trim()) return res.status(400).json({ error: 'Укажите, что закупить' });
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const lid = validLeadId(req.user.company_id, b.leadId);
  db.prepare(
    `INSERT INTO purchases (id, company_id, title, supplier, qty, needed_date, status, object, comment, lead_id, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'needed', ?, ?, ?, ?, ?, ?)`
  ).run(id, req.user.company_id, String(b.title).trim(), b.supplier || '', b.qty || '', b.neededDate || '', b.object || '', b.comment || '', lid, req.user.name, now, now);
  if (b.amount !== undefined && Number.isFinite(Number(b.amount)) && Number(b.amount) > 0) {
    db.prepare('UPDATE purchases SET amount = ? WHERE id = ?').run(Number(b.amount), id);
  }
  audit(req.user.company_id, req.user.name, lid, 'purchase.created', String(b.title).trim());
  const p = db
    .prepare(
      `SELECT p.*, l.title AS lead_title
         FROM purchases p LEFT JOIN leads l ON l.id = p.lead_id
        WHERE p.id = ?`
    )
    .get(id);
  res.json(publicPurchase(p));
});

app.patch('/api/purchases/:id', auth, (req, res) => {
  if (!canPurchases(req.user)) return res.status(403).json({ error: PURCHASE_FORBIDDEN });
  const p = db
    .prepare('SELECT * FROM purchases WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.user.company_id);
  if (!p) return res.status(404).json({ error: 'Закупка не найдена' });
  const b = req.body || {};
  const sets = [];
  const vals = [];
  if (b.title !== undefined) { sets.push('title = ?'); vals.push(String(b.title).trim() || p.title); }
  if (b.supplier !== undefined) { sets.push('supplier = ?'); vals.push(b.supplier || ''); }
  if (b.qty !== undefined) { sets.push('qty = ?'); vals.push(b.qty || ''); }
  if (b.neededDate !== undefined) { sets.push('needed_date = ?'); vals.push(b.neededDate || ''); }
  if (b.object !== undefined) { sets.push('object = ?'); vals.push(b.object || ''); }
  if (b.leadId !== undefined) {
    sets.push('lead_id = ?');
    vals.push(validLeadId(req.user.company_id, b.leadId));
  }
  if (b.amount !== undefined && Number.isFinite(Number(b.amount)) && Number(b.amount) >= 0) {
    sets.push('amount = ?'); vals.push(Number(b.amount));
  }
  if (b.comment !== undefined) { sets.push('comment = ?'); vals.push(b.comment || ''); }
  if (b.status !== undefined && ['needed', 'ordered', 'delivered'].includes(b.status)) {
    sets.push('status = ?');
    vals.push(b.status);
    audit(req.user.company_id, req.user.name, p.lead_id, 'purchase.status', `${p.title}: ${b.status}`);
  }
  if (!sets.length) return res.json(publicPurchase(p));
  sets.push('updated_at = ?');
  vals.push(new Date().toISOString());
  db.prepare(`UPDATE purchases SET ${sets.join(', ')} WHERE id = ?`).run(...vals, p.id);
  const updated = db
    .prepare(
      `SELECT p.*, l.title AS lead_title
         FROM purchases p LEFT JOIN leads l ON l.id = p.lead_id
        WHERE p.id = ?`
    )
    .get(p.id);
  res.json(publicPurchase(updated));
});

app.delete('/api/purchases/:id', auth, (req, res) => {
  if (!canPurchases(req.user)) return res.status(403).json({ error: PURCHASE_FORBIDDEN });
  const p = db
    .prepare('SELECT * FROM purchases WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.user.company_id);
  if (!p) return res.status(404).json({ error: 'Закупка не найдена' });
  db.prepare('DELETE FROM purchases WHERE id = ?').run(p.id);
  audit(req.user.company_id, req.user.name, null, 'purchase.deleted', p.title);
  res.json({ ok: true });
});

// ---------- объекты и календарь ----------
const canObjects = (user) => (user.perms || []).includes('objects');
const OBJECTS_FORBIDDEN = 'Объекты ведут строители или директор';

const publicObject = (o) => ({
  id: o.id, name: o.name, address: o.address, status: o.status,
  startDate: o.start_date, endDate: o.end_date, comment: o.comment,
  createdBy: o.created_by,
  leadId: o.lead_id || null, leadTitle: o.lead_title || '',
  createdAt: o.created_at, updatedAt: o.updated_at,
});

app.get('/api/objects', auth, (req, res) => {
  if (!canObjects(req.user)) return res.status(403).json({ error: OBJECTS_FORBIDDEN });
  const rows = db
    .prepare(
      `SELECT o.*, l.title AS lead_title
         FROM objects o
         LEFT JOIN leads l ON l.id = o.lead_id
        WHERE o.company_id = ?
        ORDER BY o.start_date, o.created_at DESC`
    )
    .all(req.user.company_id);
  res.json(rows.map(publicObject));
});

app.post('/api/objects', auth, (req, res) => {
  if (!canObjects(req.user)) return res.status(403).json({ error: OBJECTS_FORBIDDEN });
  const b = req.body || {};
  if (!String(b.name || '').trim()) return res.status(400).json({ error: 'Укажите название объекта' });
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const status = ['planned', 'active', 'done'].includes(b.status) ? b.status : 'planned';
  const lid = validLeadId(req.user.company_id, b.leadId);
  db.prepare(
    `INSERT INTO objects (id, company_id, name, address, status, start_date, end_date, comment, lead_id, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, req.user.company_id, String(b.name).trim(), b.address || '', status, b.startDate || '', b.endDate || '', b.comment || '', lid, req.user.name, now, now);
  audit(req.user.company_id, req.user.name, lid, 'object.created', String(b.name).trim());
  const o = db
    .prepare(
      `SELECT o.*, l.title AS lead_title
         FROM objects o LEFT JOIN leads l ON l.id = o.lead_id
        WHERE o.id = ?`
    )
    .get(id);
  res.json(publicObject(o));
});

app.patch('/api/objects/:id', auth, (req, res) => {
  if (!canObjects(req.user)) return res.status(403).json({ error: OBJECTS_FORBIDDEN });
  const o = db
    .prepare('SELECT * FROM objects WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.user.company_id);
  if (!o) return res.status(404).json({ error: 'Объект не найден' });
  const b = req.body || {};
  const sets = [];
  const vals = [];
  if (b.name !== undefined) { sets.push('name = ?'); vals.push(String(b.name).trim() || o.name); }
  if (b.address !== undefined) { sets.push('address = ?'); vals.push(b.address || ''); }
  if (b.startDate !== undefined) { sets.push('start_date = ?'); vals.push(b.startDate || ''); }
  if (b.endDate !== undefined) { sets.push('end_date = ?'); vals.push(b.endDate || ''); }
  if (b.comment !== undefined) { sets.push('comment = ?'); vals.push(b.comment || ''); }
  if (b.leadId !== undefined) {
    sets.push('lead_id = ?');
    vals.push(validLeadId(req.user.company_id, b.leadId));
  }
  if (b.status !== undefined && ['planned', 'active', 'done'].includes(b.status)) {
    sets.push('status = ?');
    vals.push(b.status);
    audit(req.user.company_id, req.user.name, o.lead_id, 'object.status', `${o.name}: ${b.status}`);
  }
  if (!sets.length) return res.json(publicObject(o));
  sets.push('updated_at = ?');
  vals.push(new Date().toISOString());
  db.prepare(`UPDATE objects SET ${sets.join(', ')} WHERE id = ?`).run(...vals, o.id);
  const updated = db
    .prepare(
      `SELECT o.*, l.title AS lead_title
         FROM objects o LEFT JOIN leads l ON l.id = o.lead_id
        WHERE o.id = ?`
    )
    .get(o.id);
  res.json(publicObject(updated));
});

app.delete('/api/objects/:id', auth, (req, res) => {
  if (!canObjects(req.user)) return res.status(403).json({ error: OBJECTS_FORBIDDEN });
  const o = db
    .prepare('SELECT * FROM objects WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.user.company_id);
  if (!o) return res.status(404).json({ error: 'Объект не найден' });
  db.prepare('DELETE FROM objects WHERE id = ?').run(o.id);
  audit(req.user.company_id, req.user.name, null, 'object.deleted', o.name);
  res.json({ ok: true });
});

// все записи, привязанные к заявке: сметы, объекты, закупки и поставки.
// используется в панели заявки («Привязанные записи»)
app.get('/api/leads/:id/related', auth, (req, res) => {
  const lead = db
    .prepare('SELECT id FROM leads WHERE id = ? AND company_id = ?')
    .get(req.params.id, req.user.company_id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  const estimates = db
    .prepare(`${ESTIMATE_SELECT} WHERE e.lead_id = ? ORDER BY e.created_at DESC`)
    .all(lead.id)
    .map(publicEstimate);
  const purchases = db
    .prepare(
      `SELECT p.*, l.title AS lead_title
         FROM purchases p LEFT JOIN leads l ON l.id = p.lead_id
        WHERE p.lead_id = ? ORDER BY p.created_at DESC`
    )
    .all(lead.id)
    .map(publicPurchase);
  const objects = db
    .prepare(
      `SELECT o.*, l.title AS lead_title
         FROM objects o LEFT JOIN leads l ON l.id = o.lead_id
        WHERE o.lead_id = ? ORDER BY o.created_at DESC`
    )
    .all(lead.id)
    .map(publicObject);
  res.json({ estimates, purchases, objects });
});

// ---------- открытый API и вебхуки (этап 3 роадмапа) ----------

// отправить событие на все активные вебхуки компании (fire-and-forget)
function fireWebhooks(companyId, event, payload) {
  let hooks;
  try {
    hooks = db
      .prepare('SELECT * FROM webhooks WHERE company_id = ? AND is_active = 1')
      .all(companyId);
  } catch {
    return; // таблица ещё не создана
  }
  for (const h of hooks) {
    try {
      fetch(h.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event, payload, sentAt: new Date().toISOString() }),
        signal: AbortSignal.timeout(5000),
      }).catch(() => {});
    } catch {
      // некорректный URL — пропускаем
    }
  }
}

// доступ по API-ключу компании (заголовок X-API-Key)
function apiKeyAuth(req, res, next) {
  const key = req.headers['x-api-key'];
  if (!key) return res.status(401).json({ error: 'Нужен заголовок X-API-Key' });
  const row = db.prepare('SELECT * FROM api_tokens WHERE token = ?').get(String(key));
  if (!row) return res.status(401).json({ error: 'Неверный API-ключ' });
  const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(row.company_id);
  if (!company) return res.status(401).json({ error: 'Компания не найдена' });
  // открытый API доступен только на тарифах с features.api (на «Старте» его нет)
  if (!tarFeatures(company).api) {
    return res.status(403).json({
      error: `Открытый API недоступен на тарифе «${tariffOf(company).title}». Перейдите на тариф «Бизнес» в настройках.`,
    });
  }
  req.company = company;
  next();
}

app.get('/api/v1/leads', apiKeyAuth, (req, res) => {
  const rows = db.prepare(
    `SELECT l.*, u.name AS owner_name,
            (SELECT COUNT(*) FROM documents d WHERE d.lead_id = l.id) AS doc_count
     FROM leads l
     LEFT JOIN users u ON u.company_id = l.company_id AND u.username = l.owner
     WHERE l.company_id = ? ORDER BY l.created_at DESC`
  ).all(req.company.id);
  res.json({ company: req.company.name, count: rows.length, leads: rows.map(publicLead) });
});

app.get('/api/v1/leads/:id', apiKeyAuth, (req, res) => {
  const lead = db.prepare('SELECT * FROM leads WHERE id = ? AND company_id = ?').get(req.params.id, req.company.id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  res.json(publicLead(lead));
});

app.post('/api/v1/leads', apiKeyAuth, (req, res) => {
  const b = req.body || {};
  if (!b.title?.trim()) return res.status(400).json({ error: 'Укажите название заявки' });
  const q = leadQuota(req.company);
  if (q.limit && q.used >= q.limit) {
    return res.status(403).json({
      error: `Лимит тарифа «${tariffOf(req.company).title}»: ${q.limit} заявок в месяц — лимит исчерпан (${q.used}).`,
    });
  }
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO leads (id, company_id, owner, title, client, phone, object, comment, status, deadline, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?)`
  ).run(
    id, req.company.id, b.owner || 'director', b.title.trim(),
    b.client || '', b.phone || '', b.object || '', b.comment || '', b.deadline || '', now, now
  );
  audit(req.company.id, 'api', id, 'lead.created', b.title.trim());
  fireWebhooks(req.company.id, 'lead.created', { id, title: b.title.trim() });
  res.status(201).json(publicLead(db.prepare('SELECT * FROM leads WHERE id = ?').get(id)));
});

app.patch('/api/v1/leads/:id', apiKeyAuth, (req, res) => {
  const lead = db.prepare('SELECT * FROM leads WHERE id = ? AND company_id = ?').get(req.params.id, req.company.id);
  if (!lead) return res.status(404).json({ error: 'Заявка не найдена' });
  const b = req.body || {};
  const sets = [];
  const vals = [];
  for (const f of ['title', 'client', 'phone', 'object', 'comment', 'deadline']) {
    if (b[f] !== undefined) { sets.push(`${f} = ?`); vals.push(String(b[f])); }
  }
  if (b.status !== undefined) { sets.push('status = ?'); vals.push(String(b.status)); }
  if (!sets.length) return res.status(400).json({ error: 'Нечего обновлять' });
  sets.push('updated_at = ?');
  vals.push(new Date().toISOString());
  db.prepare(`UPDATE leads SET ${sets.join(', ')} WHERE id = ?`).run(...vals, lead.id);
  const updated = db.prepare('SELECT * FROM leads WHERE id = ?').get(lead.id);
  audit(req.company.id, 'api', lead.id, 'lead.updated', `API: ${Object.keys(b).join(', ')}`);
  if (b.status !== undefined && b.status !== lead.status) {
    fireWebhooks(req.company.id, 'lead.status_changed', { id: lead.id, from: lead.status, to: b.status });
  }
  res.json(publicLead(updated));
});

// ---------- тарифы, биллинг, интеграции, API-настройки (этап 3) ----------

// три пакета подписки: Старт / Бизнес / Профи.
// features управляет доступностью: Android-приложение, push, автоматизации, API, приём писем.
// leadLimit — заявок в месяц (null = без лимита).
const TARIFS = {
  starter: {
    title: 'Старт', price: 2990, userLimit: 2, storageMb: 1024, leadLimit: 100,
    features: { app: false, push: false, automation: false, api: false, mail: false },
    desc: 'До 2 сотрудников, до 100 заявок в месяц. Только веб-версия',
  },
  business: {
    title: 'Бизнес', price: 4990, userLimit: 10, storageMb: 10240, leadLimit: null,
    features: { app: true, push: false, automation: true, api: false, mail: false },
    desc: 'До 10 сотрудников, Android-приложение (без push-уведомлений) и автоматизации',
  },
  enterprise: {
    title: 'Профи', price: 9990, userLimit: 999, storageMb: 102400, leadLimit: null,
    features: { app: true, push: true, automation: true, api: true, mail: true },
    desc: 'Без ограничений: push-уведомления, API, личный ящик для заявок',
  },
};

// возможности тарифа компании (старые записи без tariff получают «Старт»)
const tarFeatures = (c) => (TARIFS[c?.tariff || 'starter'] || TARIFS.starter).features;

// цена подключённого модуля, ₽/мес (модульный прайс, роадмап 2.0 батч 7)
const MODULE_PRICES = {
  accounting: 300,
  sales: 500,
  legal: 300,
  construction: 500,
  estimates: 300,
  purchases: 300,
  objects: 300,
};

// занятое место в хранилище компании, байты (батч 7)
const storageUsedBytes = (companyId) => {
  let sum = 0;
  try {
    for (const r of db.prepare('SELECT stored_path FROM documents WHERE company_id = ?').all(companyId)) {
      try { sum += statSync(r.stored_path).size; } catch { /* файл удалён */ }
    }
    for (const r of db.prepare('SELECT stored_path FROM photo_reports WHERE company_id = ?').all(companyId)) {
      try { sum += statSync(r.stored_path).size; } catch { /* файл удалён */ }
    }
  } catch { /* нет таблицы */ }
  return sum;
};

const tariffOf = (c) => TARIFS[c?.tariff || 'starter'] || TARIFS.starter;

// заявки, созданные компанией в текущем месяце, и лимит тарифа (null = без лимита)
const leadQuota = (company) => {
  const tar = tariffOf(company);
  const month = new Date().toISOString().slice(0, 7);
  let used = 0;
  try {
    used = db
      .prepare('SELECT COUNT(*) AS n FROM leads WHERE company_id = ? AND substr(created_at, 1, 7) = ?')
      .get(company.id, month).n;
  } catch { /* нет таблицы */ }
  return { used, limit: tar.leadLimit || null };
};

const monthlyTotalOf = (c) => {
  const tar = tariffOf(c);
  let mods = [];
  try { mods = JSON.parse(c.modules || '[]'); } catch { mods = []; }
  const modSum = mods.reduce((s, id) => s + (MODULE_PRICES[id] || 0), 0);
  return { tar, modSum, total: tar.price + modSum };
};

const publicCompanyBilling = (c) => ({
  id: c.id,
  tariff: c.tariff || 'starter',
});

function getApiToken(companyId) {
  let row = db.prepare('SELECT * FROM api_tokens WHERE company_id = ?').get(companyId);
  if (!row) {
    const token = 'scrm_' + crypto.randomUUID().replace(/-/g, '');
    db.prepare('INSERT INTO api_tokens (company_id, token, created_at) VALUES (?, ?, ?)')
      .run(companyId, token, new Date().toISOString());
    row = { token };
  }
  return row.token;
}

app.get('/api/settings', auth, (req, res) => {
  if (!hasPerm(req, 'settings')) return res.status(403).json({ error: 'Настройки доступны директору или роли с правом «Настройки»' });
  let webhooks = [];
  try {
    webhooks = db.prepare('SELECT * FROM webhooks WHERE company_id = ? ORDER BY created_at').all(req.company.id);
  } catch { /* нет таблицы */ }
  let invoices = [];
  try {
    invoices = db.prepare('SELECT * FROM invoices WHERE company_id = ? ORDER BY created_at DESC LIMIT 12').all(req.company.id);
  } catch { /* нет таблицы */ }
  // использование тарифа и модульный прайс (батч 7)
  const { tar, modSum, total } = monthlyTotalOf(req.company);
  const userCount = db.prepare('SELECT COUNT(*) AS n FROM users WHERE company_id = ?').get(req.company.id).n;
  const usedBytes = storageUsedBytes(req.company.id);
  const leadQ = leadQuota(req.company);
  res.json({
    ...publicCompanyBilling(req.company),
    apiToken: getApiToken(req.company.id),
    tariffs: Object.entries(TARIFS).map(([id, t]) => ({ id, ...t })),
    usage: {
      users: userCount,
      usersLimit: tar.userLimit,
      storageUsedMb: Math.round((usedBytes / 1048576) * 10) / 10,
      storageLimitMb: tar.storageMb,
      leadsUsed: leadQ.used,
      leadsLimit: leadQ.limit,
      tariffPrice: tar.price,
      modulesPrice: modSum,
      monthlyTotal: total,
    },
    modulePrices: Object.entries(MODULE_PRICES).map(([id, price]) => ({ id, price })),
    webhooks: webhooks.map((w) => ({ id: w.id, url: w.url, events: w.events, active: !!w.is_active })),
    invoices: invoices.map((i) => ({ id: i.id, period: i.period, tariff: i.tariff, amount: i.amount, status: i.status, createdAt: i.created_at })),
    automation: getAutomation(req.company),
    mailInbox: {
      address: `${getMailInbox(req.company).address}@${MAIL_DOMAIN}`,
      enabled: getMailImport(req.company).enabled === true,
      logs: mailLogs(req.company.id),
    },
  });
});

// настройки автоматизации (роадмап 2.0): автораспределение, «холодные» заявки
// включение и выключение модулей компании в настройках
app.patch('/api/settings/modules', auth, (req, res) => {
  if (!hasPerm(req, 'settings')) {
    return res.status(403).json({ error: 'Настройки доступны директору или роли с правом «Настройки»' });
  }
  const { modules } = req.body || {};
  if (!Array.isArray(modules)) return res.status(400).json({ error: 'Некорректный список модулей' });
  const valid = ['dashboard', 'accounting', 'sales', 'legal', 'construction', 'estimates', 'purchases', 'objects'];
  const clean = [...new Set(modules.filter((m) => valid.includes(m)))];
  if (!clean.length) return res.status(400).json({ error: 'Должен остаться хотя бы один модуль' });
  db.prepare('UPDATE companies SET modules = ? WHERE id = ?').run(JSON.stringify(clean), req.company.id);
  audit(req.user.company_id, req.user.name, null, 'settings.modules', clean.join(', '));
  const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(req.company.id);
  req.company = company;
  req.user.perms = permsFor(req.user, company);
  res.json(publicCompany(company));
});

app.patch('/api/settings/automation', auth, (req, res) => {
  if (!hasPerm(req, 'settings')) return res.status(403).json({ error: 'Настройки доступны директору или роли с правом «Настройки»' });
  if (!tarFeatures(req.company).automation) {
    return res.status(403).json({ error: 'Автоматизации недоступны на тарифе «Старт». Перейдите на тариф «Бизнес».' });
  }
  const b = req.body || {};
  const cur = getAutomation(req.company);
  let raw = {};
  try { raw = JSON.parse(req.company.automation || '{}'); } catch { raw = {}; }
  const next = {
    ...raw, // сохраняем служебные поля (например rrIndex — курсор очереди)
    autoAssign: b.autoAssign !== undefined ? !!b.autoAssign : cur.autoAssign,
    staleDays:
      b.staleDays !== undefined && Number(b.staleDays) > 0
        ? Math.min(Number(b.staleDays), 90)
        : cur.staleDays,
    assignMode:
      b.assignMode === 'least_loaded' || b.assignMode === 'round_robin'
        ? b.assignMode
        : cur.assignMode,
    assignPool: Array.isArray(b.assignPool)
      ? [
          ...new Set(
            b.assignPool.filter(
              (u) =>
                typeof u === 'string' &&
                db
                  .prepare('SELECT 1 AS x FROM users WHERE company_id = ? AND username = ?')
                  .get(req.company.id, u)
            )
          ),
        ]
      : cur.assignPool,
  };
  db.prepare('UPDATE companies SET automation = ? WHERE id = ?')
    .run(JSON.stringify(next), req.company.id);
  audit(req.company.id, req.user.name, null, 'settings.automation', JSON.stringify(next));
  res.json({ automation: next });
});

app.post('/api/settings/api-token/regenerate', auth, (req, res) => {
  if (!hasPerm(req, 'settings')) return res.status(403).json({ error: 'Настройки доступны директору или роли с правом «Настройки»' });
  if (!tarFeatures(req.company).api) {
    return res.status(403).json({ error: 'Открытый API недоступен на тарифах «Старт» и «Бизнес». Перейдите на тариф «Профи».' });
  }
  const token = 'scrm_' + crypto.randomUUID().replace(/-/g, '');
  db.prepare(
    `INSERT INTO api_tokens (company_id, token, created_at) VALUES (?, ?, ?)
     ON CONFLICT(company_id) DO UPDATE SET token = excluded.token, created_at = excluded.created_at`
  ).run(req.company.id, token, new Date().toISOString());
  audit(req.company.id, req.user.name, null, 'settings.api_token', 'ключ обновлён');
  res.json({ apiToken: token });
});

app.post('/api/settings/webhooks', auth, (req, res) => {
  if (!hasPerm(req, 'settings')) return res.status(403).json({ error: 'Настройки доступны директору или роли с правом «Настройки»' });
  const url = String(req.body?.url || '').trim();
  if (!/^https?:\/\/.+/.test(url)) return res.status(400).json({ error: 'Укажите корректный URL (http/https)' });
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO webhooks (id, company_id, url, events, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)`
  ).run(id, req.company.id, url, 'lead.created,lead.status_changed', new Date().toISOString());
  audit(req.company.id, req.user.name, null, 'settings.webhook', url);
  res.json({ id, url, events: 'lead.created,lead.status_changed', active: true });
});

app.delete('/api/settings/webhooks/:id', auth, (req, res) => {
  if (!hasPerm(req, 'settings')) return res.status(403).json({ error: 'Настройки доступны директору или роли с правом «Настройки»' });
  db.prepare('DELETE FROM webhooks WHERE id = ? AND company_id = ?').run(req.params.id, req.company.id);
  res.json({ ok: true });
});

app.post('/api/settings/webhooks/:id/test', auth, (req, res) => {
  if (!hasPerm(req, 'settings')) return res.status(403).json({ error: 'Настройки доступны директору или роли с правом «Настройки»' });
  const hook = db.prepare('SELECT * FROM webhooks WHERE id = ? AND company_id = ?').get(req.params.id, req.company.id);
  if (!hook) return res.status(404).json({ error: 'Вебхук не найден' });
  fireWebhooks(req.company.id, 'test.ping', { message: 'Проверка связи из СтройCRM' });
  res.json({ ok: true });
});

// ---------- почтовый автосбор заявок: письма из VK и других источников ----------

const getMailImport = (company) => {
  try { return JSON.parse(company.mail_import || '{}'); } catch { return {}; }
};

// личный ящик компании: адрес вида <slug>@stroycrm-pro.ru. Клиент настраивает
// переадресацию писем с заявок на этот адрес; CRM принимает письма по SMTP
// (только приём — отправка не нужна). Доступно на тарифе «Профи».
const MAIL_DOMAIN = 'stroycrm-pro.ru';

const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i',
  й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't',
  у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '',
  э: 'e', ю: 'yu', я: 'ya', ' ': '-', '.': '-', '-': '-', '_': '-',
};
const slugify = (s) => {
  let out = '';
  for (const ch of String(s).toLowerCase()) {
    out += TRANSLIT[ch] !== undefined ? TRANSLIT[ch] : (/[a-z0-9]/.test(ch) ? ch : '-');
  }
  return out.replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'company';
};

function getMailInbox(company) {
  let row = null;
  try { row = db.prepare('SELECT * FROM mail_inbox WHERE company_id = ?').get(company.id); } catch { /* нет таблицы */ }
  if (!row) {
    const base = slugify(company.name);
    let addr = base, n = 2;
    while (db.prepare('SELECT 1 AS x FROM mail_inbox WHERE address = ?').get(addr)) addr = `${base}-${n++}`;
    db.prepare('INSERT INTO mail_inbox (id, company_id, address, created_at) VALUES (?, ?, ?, ?)')
      .run(crypto.randomUUID(), company.id, addr, new Date().toISOString());
    row = db.prepare('SELECT * FROM mail_inbox WHERE company_id = ?').get(company.id);
  }
  return row;
}

const mailLogs = (companyId) => {
  try {
    return db.prepare('SELECT * FROM mail_inbox_log WHERE company_id = ? ORDER BY created_at DESC LIMIT 10').all(companyId)
      .map((l) => ({ id: l.id, from: l.from_addr, subject: l.subject, status: l.status, hasBody: !!(l.body || ''), createdAt: l.created_at }));
  } catch { return []; }
};

const logMail = (companyId, fromAddr, subject, status, leadId = '', body = '') => {
  try {
    db.prepare('INSERT INTO mail_inbox_log (id, company_id, from_addr, subject, lead_id, status, created_at, body) VALUES (?,?,?,?,?,?,?,?)')
      .run(crypto.randomUUID(), companyId || '', String(fromAddr || '').slice(0, 200), String(subject || '').slice(0, 200), leadId, status, new Date().toISOString(), String(body || '').slice(0, 20000));
  } catch { /* журнал не критичен */ }
};

const stripHtml = (html) =>
  String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();

// создать заявку из разобранного письма (владелец — автораспределение или директор)
function createLeadFromMail(company, draft, sourceInfo) {
  const q = leadQuota(company);
  if (q.limit && q.used >= q.limit) return { skipped: 'quota' };
  const auto = getAutomation(company);
  let owner = 'director';
  if (tarFeatures(company).automation && auto.autoAssign !== false) {
    owner = pickSalesByMode(company.id, auto.assignMode, auto.assignPool) || owner;
  }
  if (!db.prepare('SELECT 1 AS x FROM users WHERE company_id = ? AND username = ?').get(company.id, owner)) {
    const any = db
      .prepare("SELECT username FROM users WHERE company_id = ? ORDER BY (role = 'director') DESC, created_at LIMIT 1")
      .get(company.id);
    if (any) owner = any.username;
  }
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const title = String(draft.title || sourceInfo.subject || 'Заявка из письма').slice(0, 120);
  const comment = [
    draft.comment,
    `Источник: письмо${sourceInfo.from ? ` (${sourceInfo.from})` : ''}`,
  ].filter(Boolean).join('\n').slice(0, 500);
  db.prepare(
    `INSERT INTO leads (id, company_id, owner, title, client, phone, object, comment, status, deadline, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', '', ?, ?)`
  ).run(id, company.id, owner, title, draft.client || '', draft.phone || '', draft.object || '', comment, now, now);
  audit(company.id, 'Почтовый импорт', id, 'lead.created', `из письма: ${title}`);
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
  fireWebhooks(company.id, 'lead.created', { id, title });
  runAutomationRules(company.id, 'lead.created', lead);
  // уведомляем ответственного и директоров
  const targets = new Set([owner]);
  for (const u of db.prepare(`SELECT username FROM users WHERE company_id = ? AND role = 'director'`).all(company.id)) {
    targets.add(u.username);
  }
  for (const t of targets) {
    notify(company.id, t, id, `Новая заявка из письма: «${title}»`);
  }
  return { id };
}

// приём одного письма по SMTP: найти компанию по адресу, разобрать и завести заявку
// ---------- разбор входящих писем в заявки ----------
// Письма приходят пересылками (лид-формы VK, копия с другой почты) вместе
// со служебной шапкой «-------- Пересылаемое сообщение --------», «От кого: …»
// и подписью. В заявку она не годится: вытаскиваем данные формы (Имя, Телефон,
// Вопрос/Ответ) и приводим к привычному виду заявок — имя в заголовке,
// телефон цифрами, ответы — в комментарий.
const cleanForwardedMail = (text) => {
  let t = String(text || '');
  t = t.replace(/^\s*-+\s*Пересылаемое сообщение\s*-+\s*/im, '');
  t = t.replace(/^(?:Дата отправки|От кого|Кому|Дата|Тема|Новая заявка по форме)\s*:[^\r\n]*$/gim, '');
  t = t.replace(/^(?:Переход с рекламного объявления|Кампания|Группа|Объявление)\s*:[^\r\n]*$/gim, '');
  t = t.replace(/\r?\n--\s*(?:\r?\n[^\r\n]*)?$/, ''); // подпись в конце письма
  return t.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
};

const normalizePhoneDigits = (raw) => {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '8') d = '7' + d.slice(1);
  if (d.length === 10) d = '7' + d;
  return d.length >= 10 ? d : '';
};

function parseMailToDraft(text) {
  const t = cleanForwardedMail(text);
  const grab = (re) => { const m = t.match(re); return m ? m[1].trim() : ''; };
  const client = grab(/^(?:имя|клиент|контакт|отправитель)\s*[:\-]\s*(.+)$/im).slice(0, 80);
  let phone = normalizePhoneDigits(grab(/^(?:телефон|тел\.?|моб\.?)\s*[:\-]\s*(.+)$/im));
  if (!phone) {
    const m = t.match(/\+?\d[\d\s()-]{9,17}\d/);
    if (m) phone = normalizePhoneDigits(m[0]);
  }
  // пары «Вопрос: … / Ответ: …» — в комментарий, как «особенности» у обычных заявок
  const qa = [];
  const pairRe = /вопрос\s*:\s*([^\r\n]+)(?:\s*\r?\n\s*ответ\s*:\s*([^\r\n]+))?/gi;
  let m;
  while ((m = pairRe.exec(t)) !== null) {
    const q = m[1].trim(), a = (m[2] || '').trim();
    if (q) qa.push(a ? `${q} — ${a}` : q);
  }
  const object = grab(/^(?:объект|адрес)\s*[:\-]\s*(.+)$/im);
  let title = client || grab(/^тема\s*[:\-]\s*(.+)$/im) ||
    t.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0] || '';
  title = title.replace(/^(?:fwd|fw|пересл(?:ано)?)\s*:\s*/i, '').trim().slice(0, 120);
  const comment = (qa.length ? qa.join('; ') : t).slice(0, 500);
  return { title, client, phone, object, comment };
}

async function processIncomingMail(raw, rcptAddress) {
  const local = String(rcptAddress || '').split('@')[0].toLowerCase();
  let inbox = null;
  try { inbox = db.prepare('SELECT * FROM mail_inbox WHERE lower(address) = ?').get(local); } catch { return; }
  if (!inbox) { console.log(`[mail] неизвестный адрес получателя: ${rcptAddress}`); return; }
  const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(inbox.company_id);
  if (!company) return;
  let parsed;
  try { parsed = await simpleParser(raw); } catch (e) {
    logMail(company.id, '', '', `ошибка разбора: ${e.message}`);
    return;
  }
  const from = parsed.from?.value?.[0]?.address || '';
  const subject = parsed.subject || '';
  // текст письма сохраняем в журнал: его можно открыть в настройках
  let bodyText = (
    typeof parsed.text === 'string' && parsed.text.trim()
      ? parsed.text
      : parsed.html
        ? stripHtml(parsed.html)
        : ''
  ).trim();
  if (!bodyText) {
    // запасной вариант: письма с нестандартными переносами строк
    // парсер может не отдать тело — берём его из сырого текста после пустой строки
    const m = String(raw).match(/\r?\n\r?\n([\s\S]*)$/);
    if (m) bodyText = m[1].replace(/\r\n/g, '\n').replace(/\s+$/, '');
  }
  if (!tarFeatures(company).mail) {
    logMail(company.id, from, subject, 'приём писем недоступен на текущем тарифе', '', bodyText);
    return;
  }
  const cfg = getMailImport(company);
  if (!cfg.enabled) {
    logMail(company.id, from, subject, 'автосбор выключен', '', bodyText);
    return;
  }
  const text = [
    subject,
    bodyText,
  ].join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const draft = parseMailToDraft(text);
  if (!draft.title && !draft.client && !draft.phone) {
    logMail(company.id, from, subject, 'не удалось разобрать — заявка не создана', '', bodyText);
    return;
  }
  try {
    const r = createLeadFromMail(company, draft, { subject, from });
    if (r.skipped === 'quota') logMail(company.id, from, subject, 'лимит заявок месяца исчерпан', r.id || '', bodyText);
    else logMail(company.id, from, subject, 'заявка создана', r.id, bodyText);
  } catch (e) {
    logMail(company.id, from, subject, `ошибка: ${e.message}`, '', bodyText);
  }
}

// минимальный SMTP-приёмник (только входящие письма), 25 порт.
// Письмо на адрес компании → processIncomingMail. Порт занят — не падаем.
function startMailReceiver() {
  const server = createNetServer((sock) => {
    let rcpt = '';
    let collecting = false;
    let dataBuf = '';
    const send = (s) => { try { sock.write(s + '\r\n'); } catch { /* сокет закрыт */ } };
    send('220 stroycrm-pro.ru ESMTP СтройCRM');
    sock.on('error', () => { /* клиент отключился */ });
    sock.on('data', (buf) => {
      const chunk = buf.toString('utf8');
      if (collecting) {
        dataBuf += chunk;
        if (dataBuf.includes('\r\n.\r\n') || dataBuf.endsWith('\n.\n')) {
          collecting = false;
          const raw = dataBuf.replace(/\r?\n\.\r?\n\s*$/, '');
          dataBuf = '';
          send('250 OK: принято');
          processIncomingMail(raw, rcpt).catch((e) => console.log('[mail] ошибка приёма: ' + e.message));
        }
        return;
      }
      for (const line of chunk.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const cmd = line.split(/[\s:]/)[0].toUpperCase();
        if (cmd === 'EHLO' || cmd === 'HELO') send('250-stroycrm-pro.ru\r\n250 SIZE 15728640');
        else if (cmd === 'MAIL') { rcpt = ''; send('250 OK'); }
        else if (cmd === 'RCPT') {
          const m = line.match(/<([^>]+)>/);
          rcpt = m ? m[1] : line.split(':').slice(1).join(':').trim();
          send('250 OK');
        }
        else if (cmd === 'DATA') { send('354 End data with <CR><LF>.<CR><LF>'); collecting = true; }
        else if (cmd === 'RSET') { rcpt = ''; send('250 OK'); }
        else if (cmd === 'QUIT') { send('221 Bye'); sock.end(); }
        else send('250 OK');
      }
    });
  });
  server.on('error', (e) => console.log(`[mail] SMTP-приёмник не запущен: ${e.message}`));
  server.listen(25, '0.0.0.0', () => console.log('[mail] SMTP-приёмник на порту 25'));
}
startMailReceiver();

app.patch('/api/settings/mail-import', auth, (req, res) => {
  if (!hasPerm(req, 'settings')) return res.status(403).json({ error: 'Настройки доступны директору или роли с правом «Настройки»' });
  if (!tarFeatures(req.company).mail) {
    return res.status(403).json({ error: 'Приём писем с заявками доступен на тарифе «Профи».' });
  }
  const b = req.body || {};
  const cur = getMailImport(req.company);
  if (b.enabled !== undefined) cur.enabled = !!b.enabled;
  db.prepare('UPDATE companies SET mail_import = ? WHERE id = ?')
    .run(JSON.stringify(cur), req.company.id);
  audit(req.company.id, req.user.name, null, 'settings.mail_import', JSON.stringify(cur));
  res.json({ mailImport: cur });
});

// открыть одно входящее письмо из журнала: полный текст для просмотра
app.get('/api/settings/mail-inbox/:id', auth, (req, res) => {
  if (!hasPerm(req, 'settings')) return res.status(403).json({ error: 'Настройки доступны директору или роли с правом «Настройки»' });
  let row = null;
  try {
    row = db.prepare('SELECT * FROM mail_inbox_log WHERE id = ? AND company_id = ?').get(req.params.id, req.company.id);
  } catch { /* нет таблицы */ }
  if (!row) return res.status(404).json({ error: 'Письмо не найдено' });
  res.json({
    id: row.id,
    from: row.from_addr,
    subject: row.subject,
    status: row.status,
    leadId: row.lead_id,
    body: row.body || '',
    createdAt: row.created_at,
  });
});

app.post('/api/settings/tariff', auth, (req, res) => {
  if (!hasPerm(req, 'settings')) return res.status(403).json({ error: 'Настройки доступны директору или роли с правом «Настройки»' });
  const id = String(req.body?.tariff || '');
  const tar = TARIFS[id];
  if (!tar) return res.status(400).json({ error: 'Неизвестный тариф' });
  const now = new Date().toISOString();
  db.prepare('UPDATE companies SET tariff = ? WHERE id = ?').run(id, req.company.id);
  const period = now.slice(0, 7);
  db.prepare(
    `INSERT INTO invoices (id, company_id, period, tariff, amount, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'paid', ?)`
  ).run(crypto.randomUUID(), req.company.id, period, id, tar.price, now);
  audit(req.company.id, req.user.name, null, 'settings.tariff', `${id} (${tar.price} ₽/мес)`);
  res.json({ tariff: id, price: tar.price });
});

// раздача собранного фронтенда (npm run build в корне проекта),
// чтобы CRM открывалась по IP компьютера из локальной сети
const DIST_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
if (existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get(/^(?!\/api\/).*/, (req, res) => {
    res.sendFile(join(DIST_DIR, 'index.html'));
  });
}

// ---------- автоматизация (роадмап 2.0, пункты 0–3 мес.) ----------

// настройки автоматизации компании: { autoAssign, staleDays }
function getAutomation(company) {
  let a = {};
  try { a = JSON.parse(company.automation || '{}'); } catch { a = {}; }
  return {
    autoAssign: a.autoAssign !== false,
    staleDays: Number(a.staleDays) > 0 ? Number(a.staleDays) : 7,
    assignMode: a.assignMode === 'least_loaded' ? 'least_loaded' : 'round_robin',
    // круг автораспределения: usernames; пусто — между всеми кандидатами
    assignPool: Array.isArray(a.assignPool) ? a.assignPool : [],
  };
}

// кандидаты автораспределения: сотрудники с правом «Заявки» или ролью «Продажи»;
// если компания задала круг (assignPool) — только сотрудники из него
function salesPool(companyId, pool) {
  const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
  const users = db.prepare('SELECT * FROM users WHERE company_id = ?').all(companyId);
  const set = new Set(Array.isArray(pool) ? pool : []);
  return users
    .filter((u) => {
      const perms = permsFor(u, company);
      return u.role === 'sales' || perms.includes('manage_leads');
    })
    .filter((u) => (set.size ? set.has(u.username) : true))
    .map((u) => u.username)
    .sort();
}

// распределение между продавцами по очереди (round-robin):
// каждый новый автозаявка уходит следующему продавцу по списку.
// Курсор rrIndex хранится в настройках компании, чтобы пережил перезапуск.
function pickNextSales(companyId, pool) {
  const rows = salesPool(companyId, pool);
  if (!rows.length) return null;
  let a = {};
  try {
    a = JSON.parse(
      db.prepare('SELECT automation FROM companies WHERE id = ?').get(companyId)?.automation || '{}'
    );
  } catch { a = {}; }
  const idx = Number.isFinite(Number(a.rrIndex)) ? Number(a.rrIndex) : 0;
  const pick = rows[idx % rows.length];
  a.rrIndex = (idx + 1) % 1000000;
  db.prepare('UPDATE companies SET automation = ? WHERE id = ?')
    .run(JSON.stringify(a), companyId);
  return pick;
}

// продавец с наименьшим числом активных заявок
function pickLeastLoadedSales(companyId, pool) {
  const rows = salesPool(companyId, pool);
  if (!rows.length) return null;
  const q = rows.map(() => '?').join(',');
  const cnt = db
    .prepare(
      `SELECT owner AS username, COUNT(*) AS n FROM leads
        WHERE company_id = ? AND owner IN (${q}) AND status NOT IN ('done', 'lost')
        GROUP BY owner`
    )
    .all(companyId, ...rows);
  const load = new Map(cnt.map((r) => [r.username, r.n]));
  rows.sort((a, b) => (load.get(a) || 0) - (load.get(b) || 0) || a.localeCompare(b));
  return rows[0];
}

// выбор продавца по способу распределения: round_robin | least_loaded
function pickSalesByMode(companyId, mode, pool) {
  return mode === 'least_loaded'
    ? pickLeastLoadedSales(companyId, pool)
    : pickNextSales(companyId, pool);
}

// движок правил автоматизации: «когда событие → делать действие» (роадмап 2.0)
// события: lead.created, lead.status_changed, lead.stale
// действия: notify (owner | director | username), assign (username | round_robin | least_loaded), set_status
function runAutomationRules(companyId, event, lead, prevStatus = '') {
  // на тарифах без автоматизаций (features.automation) движок не работает
  let comp = null;
  try {
    comp = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
    if (comp && !tarFeatures(comp).automation) return;
  } catch { /* нет таблицы — продолжаем как раньше */ }
  let rules;
  try {
    rules = db.prepare(
      `SELECT * FROM automation_rules
        WHERE company_id = ? AND enabled = 1 AND event = ?`
    ).all(companyId, event);
  } catch {
    return;
  }
  for (const r of rules) {
    try {
      if (r.from_status && r.from_status !== prevStatus) continue;
      if (r.to_status && r.to_status !== lead.status) continue;
      if (r.action_type === 'notify') {
        const targets = new Set();
        if (!r.action_value || r.action_value === 'owner') targets.add(lead.owner);
        else if (r.action_value === 'director') {
          for (const u of db.prepare(
            `SELECT username FROM users WHERE company_id = ? AND role = 'director'`
          ).all(companyId)) targets.add(u.username);
        } else targets.add(r.action_value);
        for (const t of targets) {
          if (!t || t === 'system') continue;
          notify(companyId, t, lead.id,
            `Правило «${r.name}»: заявка «${lead.title}» — сработало правило автоматизации`);
        }
      } else if (r.action_type === 'assign') {
        // 'round_robin' — по очереди, 'least_loaded' (и пустое) — наименее загруженному
        const pool = getAutomation(comp || { automation: '{}' }).assignPool;
        const pick =
          r.action_value && r.action_value !== 'least_loaded' && r.action_value !== 'round_robin'
            ? r.action_value
            : r.action_value === 'least_loaded'
              ? pickLeastLoadedSales(companyId, pool)
              : pickNextSales(companyId, pool);
        if (pick && pick !== lead.owner) {
          db.prepare('UPDATE leads SET owner = ?, updated_at = ? WHERE id = ?')
            .run(pick, new Date().toISOString(), lead.id);
          notify(companyId, pick, lead.id,
            `Правило «${r.name}»: вам назначена заявка «${lead.title}»`);
          audit(companyId, 'system', lead.id, 'rule.assign', r.name);
        }
      } else if (r.action_type === 'set_status' && r.action_value) {
        if (r.action_value !== lead.status) {
          db.prepare('UPDATE leads SET status = ?, updated_at = ? WHERE id = ?')
            .run(r.action_value, new Date().toISOString(), lead.id);
          audit(companyId, 'system', lead.id, 'rule.status', `${r.name} → ${r.action_value}`);
        }
      }
      audit(companyId, 'system', lead.id, 'rule.triggered',
        `${r.name}: ${event}${r.to_status ? ' (' + r.to_status + ')' : ''} → ${r.action_type}`);
    } catch {
      /* одно правило не должно ронять остальные */
    }
  }
}

// ---------- конструктор автоматизаций (роадмап 2.0, 1–4 мес.) ----------

const RULE_EVENTS = ['lead.created', 'lead.status_changed', 'lead.stale'];
const RULE_ACTIONS = ['notify', 'assign', 'set_status'];

const AUTOMATION_PRESETS = [
  {
    id: 'new_notify_director',
    title: 'Новая заявка → уведомить директора',
    rule: { name: 'Новая заявка → директор', event: 'lead.created', fromStatus: '', toStatus: '', actionType: 'notify', actionValue: 'director' },
  },
  {
    id: 'done_notify_owner',
    title: 'Заявка выиграна → уведомить владельца',
    rule: { name: 'Выиграна → владелец', event: 'lead.status_changed', fromStatus: '', toStatus: 'done', actionType: 'notify', actionValue: 'owner' },
  },
  {
    id: 'stale_reassign',
    title: 'Замолчала → передать по очереди другому продавцу',
    rule: { name: 'Замолчала → перегруппировать', event: 'lead.stale', fromStatus: '', toStatus: '', actionType: 'assign', actionValue: 'round_robin' },
  },
];

app.get('/api/automation/rules', auth, (req, res) => {
  if (!hasPerm(req, 'automation')) return res.status(403).json({ error: 'Автоматизация доступна директору или роли с правом «Автоматизация»' });
  const rules = db.prepare(
    'SELECT * FROM automation_rules WHERE company_id = ? ORDER BY created_at'
  ).all(req.company.id);
  res.json(rules.map((r) => ({
    id: r.id, name: r.name, event: r.event,
    fromStatus: r.from_status, toStatus: r.to_status,
    actionType: r.action_type, actionValue: r.action_value,
    enabled: !!r.enabled,
  })));
});

app.post('/api/automation/rules', auth, (req, res) => {
  if (!hasPerm(req, 'automation')) return res.status(403).json({ error: 'Автоматизация доступна директору или роли с правом «Автоматизация»' });
  if (!tarFeatures(req.company).automation) {
    return res.status(403).json({ error: 'Автоматизации недоступны на тарифе «Старт». Перейдите на тариф «Бизнес».' });
  }
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Укажите название правила' });
  if (!RULE_EVENTS.includes(b.event)) return res.status(400).json({ error: 'Неизвестное событие' });
  if (!RULE_ACTIONS.includes(b.actionType)) return res.status(400).json({ error: 'Неизвестное действие' });
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO automation_rules (id, company_id, name, event, from_status, to_status, action_type, action_value, enabled, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(id, req.company.id, name, b.event, b.fromStatus || '', b.toStatus || '', b.actionType, b.actionValue || '', new Date().toISOString());
  audit(req.company.id, req.user.name, null, 'rule.created', name);
  res.json({ id });
});

app.patch('/api/automation/rules/:id', auth, (req, res) => {
  if (!hasPerm(req, 'automation')) return res.status(403).json({ error: 'Автоматизация доступна директору или роли с правом «Автоматизация»' });
  const rule = db.prepare(
    'SELECT * FROM automation_rules WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.company.id);
  if (!rule) return res.status(404).json({ error: 'Правило не найдено' });
  const b = req.body || {};
  const sets = [];
  const vals = [];
  if (b.enabled !== undefined) { sets.push('enabled = ?'); vals.push(b.enabled ? 1 : 0); }
  if (b.name !== undefined && String(b.name).trim()) { sets.push('name = ?'); vals.push(String(b.name).trim()); }
  if (!sets.length) return res.status(400).json({ error: 'Нечего обновлять' });
  db.prepare(`UPDATE automation_rules SET ${sets.join(', ')} WHERE id = ?`)
    .run(...vals, rule.id);
  audit(req.company.id, req.user.name, null, 'rule.updated', rule.name);
  res.json({ ok: true });
});

app.delete('/api/automation/rules/:id', auth, (req, res) => {
  if (!hasPerm(req, 'automation')) return res.status(403).json({ error: 'Автоматизация доступна директору или роли с правом «Автоматизация»' });
  const rule = db.prepare(
    'SELECT * FROM automation_rules WHERE id = ? AND company_id = ?'
  ).get(req.params.id, req.company.id);
  if (!rule) return res.status(404).json({ error: 'Правило не найдено' });
  db.prepare('DELETE FROM automation_rules WHERE id = ?').run(rule.id);
  audit(req.company.id, req.user.name, null, 'rule.deleted', rule.name);
  res.json({ ok: true });
});

// готовые наборы правил одним нажатием
app.post('/api/automation/presets', auth, (req, res) => {
  if (!hasPerm(req, 'automation')) return res.status(403).json({ error: 'Автоматизация доступна директору или роли с правом «Автоматизация»' });
  if (!tarFeatures(req.company).automation) {
    return res.status(403).json({ error: 'Автоматизации недоступны на тарифе «Старт». Перейдите на тариф «Бизнес».' });
  }
  const ids = Array.isArray(req.body?.presets) ? req.body.presets : [];
  let added = 0;
  for (const p of AUTOMATION_PRESETS.filter((p) => ids.includes(p.id))) {
    const exists = db.prepare(
      'SELECT id FROM automation_rules WHERE company_id = ? AND name = ?'
    ).get(req.company.id, p.rule.name);
    if (exists) continue;
    db.prepare(
      `INSERT INTO automation_rules (id, company_id, name, event, from_status, to_status, action_type, action_value, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(crypto.randomUUID(), req.company.id, p.rule.name, p.rule.event,
      p.rule.fromStatus, p.rule.toStatus, p.rule.actionType, p.rule.actionValue,
      new Date().toISOString());
    added++;
  }
  audit(req.company.id, req.user.name, null, 'rule.presets', `добавлено правил: ${added}`);
  res.json({ added });
});

// журнал срабатываний правил
app.get('/api/automation/log', auth, (req, res) => {
  if (!hasPerm(req, 'automation')) return res.status(403).json({ error: 'Автоматизация доступна директору или роли с правом «Автоматизация»' });
  const rows = db.prepare(
    `SELECT * FROM audit_log WHERE company_id = ? AND action IN ('rule.triggered', 'rule.assign', 'rule.status')
      ORDER BY id DESC LIMIT 100`
  ).all(req.company.id);
  res.json(rows.map((r) => ({
    id: r.id, userName: r.user_name, action: r.action,
    details: r.details, createdAt: r.created_at,
  })));
});

// быстрый ввод: текст письма или пропущенного звонка → черновик заявки
function parseQuickText(text) {
  const t = String(text || '').trim();
  const grab = (re) => {
    const m = t.match(re);
    return m ? m[1].trim() : '';
  };
  const phone = grab(/(\+7[\d\s().-]{9,17}|\d[\d\s()-.]{8,15})/);
  const client =
    grab(/^(?:клиент|отправитель|от)\s*[:\-]\s*(.+)$/im);
  const object = grab(/^(?:объект|адрес)\s*[:\-]\s*(.+)$/im);
  const title =
    grab(/^тема\s*[:\-]\s*(.+)$/im) ||
    t.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0]?.slice(0, 80) ||
    '';
  // если в первой строке нашли имя клиента — не дублируем его в теме
  const cleanTitle = client && title.includes(client) ? '' : title;
  return {
    title: cleanTitle,
    client,
    phone: phone || '',
    object,
    comment: t.slice(0, 500),
  };
}

app.post('/api/leads/quick', auth, (req, res) => {
  if (!canAccess(req.user, req.company, 'sales')) {
    return res.status(403).json({ error: 'Нет доступа к продажам' });
  }
  const draft = parseQuickText(req.body?.text);
  if (!draft.title && !draft.client && !draft.phone) {
    return res.status(400).json({ error: 'В тексте не найдено ни темы, ни клиента, ни телефона' });
  }
  audit(req.user.company_id, req.user.name, null, 'lead.quick_draft',
    [draft.title, draft.client, draft.phone].filter(Boolean).join(' / '));
  res.json(draft);
});

// массовые операции (роадмап 2.0): пакетная смена статуса выбранных заявок
const VALID_STATUSES = ['new', 'work', 'legal', 'quote', 'contract', 'accounting', 'construction', 'done', 'lost'];

app.post('/api/leads/bulk', auth, (req, res) => {
  const { ids, status, notifyOwners } = req.body || {};
  if (!Array.isArray(ids) || !ids.length) {
    return res.status(400).json({ error: 'Не выбраны заявки' });
  }
  if (!VALID_STATUSES.includes(status)) {
    return res.status(400).json({ error: 'Неизвестный статус' });
  }
  const now = new Date().toISOString();
  let updated = 0;
  const skipped = [];
  for (const id of ids) {
    const lead = db.prepare('SELECT * FROM leads WHERE id = ? AND company_id = ?').get(id, req.user.company_id);
    if (!lead || !canEditLead(lead, req.user) || lead.status === status) {
      skipped.push(String(id));
      continue;
    }
    db.prepare('UPDATE leads SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, now, lead.id);
    audit(req.user.company_id, req.user.name, lead.id, 'lead.bulk',
      `статус: ${lead.status} → ${status}`);
    fireWebhooks(req.user.company_id, 'lead.status_changed', {
      id: lead.id, from: lead.status, to: status,
    });
    updated++;
  }
  // массовая рассылка: уведомляем владельцев и директоров
  if (updated && notifyOwners) {
    const targets = new Set();
    for (const u of db.prepare(
      `SELECT username FROM users WHERE company_id = ? AND role IN ('director', 'sales')`
    ).all(req.user.company_id)) targets.add(u.username);
    for (const t of targets) {
      if (t === req.user.username) continue;
      notify(req.user.company_id, t, null,
        `Массовая операция: ${updated} заяв(ок) переведено в статус «${status}»`);
    }
  }
  audit(req.user.company_id, req.user.name, null, 'lead.bulk_run',
    `${updated} обновлено, ${skipped.length} пропущено`);
  res.json({ updated, skipped: skipped.length });
});

// ---------- SLA: подсветка и эскалация просроченных заявок (этап 2) ----------
// раз в 15 минут ищем заявки с прошедшим сроком, не доведённые до конца,
// уведомляем владельца и директоров; повторно — не чаще раза в сутки.
function scanOverdue() {
  const today = new Date().toISOString().slice(0, 10);
  let leads;
  try {
    leads = db.prepare(
      `SELECT * FROM leads
        WHERE deadline != '' AND deadline < ? AND status NOT IN ('done', 'lost')`
    ).all(today);
  } catch {
    return; // колонка ещё не добавлена (старая БД без миграции)
  }
  for (const lead of leads) {
    const last = db.prepare(
      `SELECT created_at FROM audit_log
        WHERE lead_id = ? AND action = 'sla.overdue'
        ORDER BY id DESC LIMIT 1`
    ).get(lead.id);
    if (last && Date.now() - new Date(last.created_at).getTime() < 24 * 3600 * 1000) continue;
    audit(lead.company_id, 'system', lead.id, 'sla.overdue', `срок: ${lead.deadline}`);
    const targets = new Set([lead.owner]);
    for (const u of db.prepare(
      `SELECT username FROM users WHERE company_id = ? AND role = 'director'`
    ).all(lead.company_id)) targets.add(u.username);
    for (const t of targets) {
      notify(lead.company_id, t, lead.id,
        `Просрочен срок по заявке «${lead.title}» (до ${lead.deadline})`);
    }
  }
}
setInterval(scanOverdue, 15 * 60 * 1000);
scanOverdue();

// «холодные» заявки (роадмап 2.0): нет движения N дней — напоминание
// ответственному и плашка директору; повторно — не чаще раза в N дней.
function scanStale() {
  let rows;
  try {
    rows = db.prepare(
      `SELECT l.*, c.automation FROM leads l
        JOIN companies c ON c.id = l.company_id
        WHERE l.status NOT IN ('done', 'lost')`
    ).all();
  } catch {
    return;
  }
  for (const lead of rows) {
    const auto = getAutomation({ automation: lead.automation });
    const days = Number(auto.staleDays) > 0 ? Number(auto.staleDays) : 7;
    const cutoff = Date.now() - days * 24 * 3600 * 1000;
    if (new Date(lead.updated_at).getTime() > cutoff) continue;
    const last = db.prepare(
      `SELECT created_at FROM audit_log
        WHERE lead_id = ? AND action = 'lead.stale'
        ORDER BY id DESC LIMIT 1`
    ).get(lead.id);
    if (last && Date.now() - new Date(last.created_at).getTime() < days * 24 * 3600 * 1000) continue;
    const staleDays = Math.floor((Date.now() - new Date(lead.updated_at).getTime()) / (24 * 3600 * 1000));
    audit(lead.company_id, 'system', lead.id, 'lead.stale', `без движения ${staleDays} дн.`);
    const targets = new Set([lead.owner]);
    for (const u of db.prepare(
      `SELECT username FROM users WHERE company_id = ? AND role = 'director'`
    ).all(lead.company_id)) targets.add(u.username);
    for (const t of targets) {
      notify(lead.company_id, t, lead.id,
        `Заявка «${lead.title}» без движения ${staleDays} дн. — проверьте статус`);
    }
    runAutomationRules(lead.company_id, 'lead.stale', lead);
  }
}
setInterval(scanStale, 60 * 60 * 1000);
scanStale();

// почтовый автосбор: каждые 3 минуты проверяем ящики компаний с включённым импортом
const mainServer = app.listen(PORT, '0.0.0.0', () => {
  console.log(`[stroycrm] API на http://localhost:${PORT}`);
});
// если порт занят — сервер уже запущен другой копией; тихо выходим
mainServer.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log(`[stroycrm] порт ${PORT} уже занят — сервер, видимо, уже запущен`);
    process.exit(0);
  }
  console.log(`[stroycrm] ошибка API-сервера: ${e.message}`);
});

// HTTP на 80 порту: доступ по http://localhost и http://<ip> без порта,
// помимо домена https://stroycrm-pro.ru. Если порт занят — не падаем.
{
  const { createServer } = await import('node:http');
  const httpServer = createServer(app).listen(80, '0.0.0.0', () => {
    console.log('[stroycrm] HTTP на порту 80 (http://localhost)');
  });
  httpServer.on('error', (e) => {
    console.log(`[stroycrm] порт 80 не поднят: ${e.message}`);
  });
}

// HTTPS: если сертификат выпущен (win-acme + Let's Encrypt), поднимаем 443
{
  const CERT_PEM = join(__dirname, '..', '..', 'tools', 'certs', 'stroycrm-pro.ru-fullchain.crt');
  const KEY_PEM = join(__dirname, '..', '..', 'tools', 'certs', 'stroycrm-pro.ru.key');
  if (existsSync(CERT_PEM) && existsSync(KEY_PEM)) {
    const { createServer } = await import('node:https');
    createServer({ cert: readFileSync(CERT_PEM), key: readFileSync(KEY_PEM) }, app)
      .listen(443, '0.0.0.0', () => {
        console.log('[stroycrm] HTTPS на порту 443 (сертификат Let\'s Encrypt)');
      });
  }
}