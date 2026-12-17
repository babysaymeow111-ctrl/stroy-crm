// База данных СтройCRM: SQLite (node:sqlite, встроен в Node 22+).
// Схема мультикомпаннийная: companies → users → leads → documents, плюс audit_log.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, 'data');
const UPLOADS_DIR = join(__dirname, 'uploads');
mkdirSync(DATA_DIR, { recursive: true });
mkdirSync(UPLOADS_DIR, { recursive: true });

export const db = new DatabaseSync(join(DATA_DIR, 'stroycrm.db'));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS companies (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    modules TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (company_id, username)
  );

  CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    owner TEXT NOT NULL,
    title TEXT NOT NULL,
    client TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    object TEXT NOT NULL DEFAULT '',
    comment TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    mime TEXT NOT NULL DEFAULT '',
    size INTEGER NOT NULL DEFAULT 0,
    stored_path TEXT NOT NULL,
    uploaded_by TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id TEXT NOT NULL,
    user_name TEXT NOT NULL,
    lead_id TEXT,
    action TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  -- Сметы и калькуляции
  CREATE TABLE IF NOT EXISTS estimates (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    client TEXT NOT NULL DEFAULT '',
    object TEXT NOT NULL DEFAULT '',
    lead_id TEXT REFERENCES leads(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'draft', -- draft | sent | approved | rejected
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS estimate_items (
    id TEXT PRIMARY KEY,
    estimate_id TEXT NOT NULL REFERENCES estimates(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    unit TEXT NOT NULL DEFAULT 'шт.',
    qty REAL NOT NULL DEFAULT 0,
    price REAL NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0
  );

  -- Закупки и поставки
  CREATE TABLE IF NOT EXISTS purchases (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    supplier TEXT NOT NULL DEFAULT '',
    qty TEXT NOT NULL DEFAULT '',
    needed_date TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'needed', -- needed | ordered | delivered
    object TEXT NOT NULL DEFAULT '',
    comment TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  -- Объекты и календарь
  CREATE TABLE IF NOT EXISTS objects (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    address TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'planned', -- planned | active | done
    start_date TEXT NOT NULL DEFAULT '',
    end_date TEXT NOT NULL DEFAULT '',
    comment TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  -- Обсуждения внутри заявки (этап 1 роадмапа)
  CREATE TABLE IF NOT EXISTS lead_comments (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    user_name TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  -- Уведомления в интерфейсе (этап 1 роадмапа)
  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    user_username TEXT NOT NULL,
    lead_id TEXT,
    text TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  -- Этап 3 роадмапа: открытый API, вебхуки и биллинг
  CREATE TABLE IF NOT EXISTS api_tokens (
    company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
    token TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS webhooks (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    events TEXT NOT NULL DEFAULT 'lead.created,lead.status_changed',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    period TEXT NOT NULL,
    tariff TEXT NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'paid',
    created_at TEXT NOT NULL
  );

  -- Токены устройств Android для push-уведомлений (мобильное приложение)
  CREATE TABLE IF NOT EXISTS device_tokens (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    user_username TEXT NOT NULL,
    token TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (user_username, token)
  );

  CREATE INDEX IF NOT EXISTS idx_users_company ON users(company_id);
  CREATE INDEX IF NOT EXISTS idx_leads_company ON leads(company_id);
  CREATE INDEX IF NOT EXISTS idx_docs_lead ON documents(lead_id);
  CREATE INDEX IF NOT EXISTS idx_estimates_company ON estimates(company_id);
  CREATE INDEX IF NOT EXISTS idx_est_items_estimate ON estimate_items(estimate_id);
  CREATE INDEX IF NOT EXISTS idx_purchases_company ON purchases(company_id);
  CREATE INDEX IF NOT EXISTS idx_objects_company ON objects(company_id);
  CREATE INDEX IF NOT EXISTS idx_comments_lead ON lead_comments(lead_id);
  CREATE INDEX IF NOT EXISTS idx_notifs_user ON notifications(company_id, user_username);
  CREATE INDEX IF NOT EXISTS idx_device_tokens_user ON device_tokens(company_id, user_username);

  -- правила автоматизации: «когда событие → делать действие» (роадмап 2.0)
  CREATE TABLE IF NOT EXISTS automation_rules (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    event TEXT NOT NULL,
    from_status TEXT NOT NULL DEFAULT '',
    to_status TEXT NOT NULL DEFAULT '',
    action_type TEXT NOT NULL,
    action_value TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  -- клиентский портал 2.0 (роадмап): ссылка, чат, подпись, оплата
  CREATE TABLE IF NOT EXISTS portal_links (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS portal_messages (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    sender TEXT NOT NULL,
    sender_name TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS portal_signatures (
    id TEXT PRIMARY KEY,
    lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    signer_name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS portal_payments (
    id TEXT PRIMARY KEY,
    lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    amount INTEGER NOT NULL,
    method TEXT NOT NULL DEFAULT 'sbp',
    status TEXT NOT NULL DEFAULT 'paid',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_portal_links_lead ON portal_links(lead_id);
  CREATE INDEX IF NOT EXISTS idx_portal_msgs_lead ON portal_messages(lead_id);
  CREATE INDEX IF NOT EXISTS idx_portal_msgs_unread ON portal_messages(company_id, is_read);

  CREATE TABLE IF NOT EXISTS photo_reports (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    caption TEXT NOT NULL DEFAULT '',
    stored_path TEXT NOT NULL,
    author TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_photo_reports_lead ON photo_reports(lead_id);

  CREATE TABLE IF NOT EXISTS lead_stages (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    due_date TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    done_at TEXT,
    notified_key TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_lead_stages_lead ON lead_stages(lead_id);
  CREATE INDEX IF NOT EXISTS idx_lead_stages_due ON lead_stages(company_id, done, due_date);
`);

// миграция: сотрудник, созданный директором, обязан сменить пароль при первом входе
{
  const cols = db.prepare(`PRAGMA table_info(users)`).all();
  if (!cols.some((c) => c.name === 'must_change_password')) {
    db.exec(
      `ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0`
    );
    console.log('[db] migration: users.must_change_password');
  }
}

// миграция: срок заявки для SLA (этап 2 роадмапа)
{
  const cols = db.prepare(`PRAGMA table_info(leads)`).all();
  if (!cols.some((c) => c.name === 'deadline')) {
    db.exec(
      `ALTER TABLE leads ADD COLUMN deadline TEXT NOT NULL DEFAULT ''`
    );
    console.log('[db] migration: leads.deadline');
  }
}

// миграция: тариф и интеграции компании (этап 3 роадмапа)
{
  const cols = db.prepare(`PRAGMA table_info(companies)`).all();
  if (!cols.some((c) => c.name === 'tariff')) {
    db.exec(`ALTER TABLE companies ADD COLUMN tariff TEXT NOT NULL DEFAULT 'starter'`);
    console.log('[db] migration: companies.tariff');
  }
  if (!cols.some((c) => c.name === 'integrations')) {
    db.exec(`ALTER TABLE companies ADD COLUMN integrations TEXT NOT NULL DEFAULT '{}'`);
    console.log('[db] migration: companies.integrations');
  }
  // миграция: настройки автоматизации (роадмап 2.0, пункт 0–3 мес.)
  if (!cols.some((c) => c.name === 'automation')) {
    db.exec(`ALTER TABLE companies ADD COLUMN automation TEXT NOT NULL DEFAULT '{}'`);
    console.log('[db] migration: companies.automation');
  }
}

// миграция: сумма закупки для P&L (роадмап 2.0, батч 5)
{
  const cols = db.prepare(`PRAGMA table_info(purchases)`).all();
  if (!cols.some((c) => c.name === 'amount')) {
    db.exec(`ALTER TABLE purchases ADD COLUMN amount REAL NOT NULL DEFAULT 0`);
    console.log('[db] migration: purchases.amount');
  }
}

// миграция: привязка закупок и объектов к заявкам
// (сметы уже содержат lead_id — см. CREATE TABLE estimates)
{
  const cols = db.prepare(`PRAGMA table_info(purchases)`).all();
  if (!cols.some((c) => c.name === 'lead_id')) {
    db.exec(`ALTER TABLE purchases ADD COLUMN lead_id TEXT`);
    console.log('[db] migration: purchases.lead_id');
  }
  const ocols = db.prepare(`PRAGMA table_info(objects)`).all();
  if (!ocols.some((c) => c.name === 'lead_id')) {
    db.exec(`ALTER TABLE objects ADD COLUMN lead_id TEXT`);
    console.log('[db] migration: objects.lead_id');
  }
}

// миграция: почтовый автосбор заявок (личный ящик компании, приём по SMTP)
{
  const cols = db.prepare(`PRAGMA table_info(companies)`).all();
  if (!cols.some((c) => c.name === 'mail_import')) {
    db.exec(`ALTER TABLE companies ADD COLUMN mail_import TEXT NOT NULL DEFAULT '{}'`);
    console.log('[db] migration: companies.mail_import');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS mail_inbox (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      address TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT ''
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS mail_inbox_log (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL DEFAULT '',
      from_addr TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      lead_id TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT ''
    )
  `);
  {
    const cols = db.prepare(`PRAGMA table_info(mail_inbox_log)`).all();
    if (!cols.some((c) => c.name === 'body')) {
      db.exec(`ALTER TABLE mail_inbox_log ADD COLUMN body TEXT NOT NULL DEFAULT ''`);
      console.log('[db] migration: mail_inbox_log.body');
    }
  }
}

// миграция: администраторы платформы (админ-панель admin.stroycrm-pro.ru)
{
  const cols = db.prepare(`PRAGMA table_info(users)`).all();
  if (!cols.some((c) => c.name === 'platform_admin')) {
    db.exec(`ALTER TABLE users ADD COLUMN platform_admin INTEGER NOT NULL DEFAULT 0`);
    console.log('[db] migration: users.platform_admin');
    // первый аккаунт с логином admin становится администратором платформы
    db.prepare(
      `UPDATE users SET platform_admin = 1 WHERE username = 'admin' AND platform_admin = 0`
    ).run();
  }
}

// миграция: свои роли компании (комбинируемые разрешения)
{
  db.exec(`
    CREATE TABLE IF NOT EXISTS custom_roles (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      name TEXT NOT NULL,
      perms TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    )
  `);
  const cols = db.prepare(`PRAGMA table_info(users)`).all();
  if (!cols.some((c) => c.name === 'role_id')) {
    db.exec(`ALTER TABLE users ADD COLUMN role_id TEXT NOT NULL DEFAULT ''`);
    console.log('[db] migration: users.role_id');
  }
  // клиент на портале видит только отмеченные документы
  const docCols = db.prepare(`PRAGMA table_info(documents)`).all();
  if (!docCols.some((c) => c.name === 'client_visible')) {
    db.exec(`ALTER TABLE documents ADD COLUMN client_visible INTEGER NOT NULL DEFAULT 0`);
    console.log('[db] migration: documents.client_visible');
  }
}

export { UPLOADS_DIR };

// ---------- сид демо-данных (первый запуск) ----------
const MODS = ['sales', 'legal', 'accounting', 'construction', 'estimates', 'purchases', 'objects'];

export function seedIfEmpty() {
  // сид выполняется только при первом запуске новой БД: после него создаётся
  // маркерный файл, чтобы очистка компаний не приводила к повторному сиду
  const marker = join(DATA_DIR, '.seeded');
  if (existsSync(marker)) return;
  const row = db.prepare('SELECT COUNT(*) AS n FROM companies').get();
  if (row.n > 0) { writeFileSync(marker, new Date().toISOString()); return; }

  const now = new Date().toISOString();
  const companyId = crypto.randomUUID();
  db.prepare(
    'INSERT INTO companies (id, name, modules, created_at) VALUES (?, ?, ?, ?)'
  ).run(companyId, 'СтройГрупп', JSON.stringify(MODS), now);

  const addUser = db.prepare(
    `INSERT INTO users (id, company_id, name, username, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const hash = (p) => bcrypt.hashSync(p, 10);
  addUser.run(crypto.randomUUID(), companyId, 'Директор', 'director', hash('director123'), 'director', now);
  addUser.run(crypto.randomUUID(), companyId, 'Иванов Игорь', 'ivanov', hash('demo123'), 'sales', now);
  addUser.run(crypto.randomUUID(), companyId, 'Петрова Анна', 'petrova', hash('demo123'), 'sales', now);
  addUser.run(crypto.randomUUID(), companyId, 'Сидоров Павел', 'sidorov', hash('demo123'), 'sales', now);
  addUser.run(crypto.randomUUID(), companyId, 'Кузнецова Мария', 'lawyer', hash('demo123'), 'legal', now);
  addUser.run(crypto.randomUUID(), companyId, 'Смирнова Ольга', 'buh', hash('demo123'), 'accounting', now);
  addUser.run(crypto.randomUUID(), companyId, 'Фёдоров Андрей', 'stroitel', hash('demo123'), 'construction', now);

  const addLead = db.prepare(
    `INSERT INTO leads (id, company_id, owner, title, client, phone, object, comment, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  addLead.run(
    crypto.randomUUID(), companyId, 'petrova',
    'Забор из профнастила', 'Коледино, уч. 14', '+7 900 123-45-67',
    'Забор по периметру участка', 'Замер выполнен, ждём смету', 'legal', now, now
  );

  console.log('[db] seeded demo company СтройГрупп');
  writeFileSync(marker, new Date().toISOString());
}