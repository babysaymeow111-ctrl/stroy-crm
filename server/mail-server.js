// IMAP-сервер СтройCRM: личный ящик компании как настоящий почтовый ящик.
// Ящик открывается в Outlook по IMAP: логин — полный адрес (<slug>@stroycrm-pro.ru),
// пароль — пароль ящика из mail_inbox (bcrypt). INBOX = журнал писем компании
// (mail_inbox_log в порядке получения), Sent = mail_sent (отправка на стороне CRM
// не настроена — папка существует для симметрии, Outlook может класть туда копии).
// Сертификат: server/data/mail-cert.pem + mail-key.pem (self-signed, node-forge);
// при наличии — STARTTLS на 143 и implicit TLS на 993. Без сертификата — без TLS.
import { createServer as createNetServer, connect as netConnect } from 'node:net';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createTlsServer, createSecureContext, TLSSocket } from 'node:tls';
import { randomBytes, randomUUID } from 'node:crypto';
import dns from 'node:dns';
import bcrypt from 'bcryptjs';
import { db } from './db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const MAIL_HOST = 'stroycrm-pro.ru';
// стандартные папки ящика: Outlook ожидает их в списке, даже если пустые
const FOLDERS = ['INBOX', 'Sent', 'Drafts', 'Trash', 'Junk'];
const IMAP_PORT = 143;
const IMAPS_PORT = 993;
const CERT_FILE = join(__dirname, 'data', 'mail-cert.pem');
const KEY_FILE = join(__dirname, 'data', 'mail-key.pem');

// ---------- миграции: пароль ящика, флаги писем, таблица Sent ----------
{
  const cols = db.prepare(`PRAGMA table_info(mail_inbox)`).all();
  if (!cols.some((c) => c.name === 'password_hash')) {
    db.exec(`ALTER TABLE mail_inbox ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''`);
    console.log('[mail] migration: mail_inbox.password_hash');
  }
  if (!cols.some((c) => c.name === 'password_updated_at')) {
    db.exec(`ALTER TABLE mail_inbox ADD COLUMN password_updated_at TEXT NOT NULL DEFAULT ''`);
    console.log('[mail] migration: mail_inbox.password_updated_at');
  }
  const logCols = db.prepare(`PRAGMA table_info(mail_inbox_log)`).all();
  if (!logCols.some((c) => c.name === 'imap_flags')) {
    db.exec(`ALTER TABLE mail_inbox_log ADD COLUMN imap_flags TEXT NOT NULL DEFAULT ''`);
    console.log('[mail] migration: mail_inbox_log.imap_flags');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS mail_sent (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL DEFAULT '',
      mail_inbox_id TEXT NOT NULL DEFAULT '',
      from_addr TEXT NOT NULL DEFAULT '',
      to_addr TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT ''
    )
  `);
}

// ---------- TLS: self-signed сертификат, если ещё не выпущен ----------
let TLS = null; // { cert, key } если сертификат есть

async function loadTls() {
  if (existsSync(CERT_FILE) && existsSync(KEY_FILE)) {
    // сначала настоящий сертификат Let's Encrypt (ему доверяет Outlook),
    // self-signed — только если его нет
    const acmeCert = join(__dirname, '..', '..', 'tools', 'certs', 'stroycrm-pro.ru-fullchain.crt');
    const acmeKey = join(__dirname, '..', '..', 'tools', 'certs', 'stroycrm-pro.ru.key');
    try {
      const cert = readFileSync(acmeCert);
      const key = readFileSync(acmeKey);
      createSecureContext({ cert, key });
      console.log('[mail] TLS: сертификат Let\'s Encrypt');
      return { cert, key };
    } catch { /* нет — пробую self-signed */ }
    try {
      const cert = readFileSync(CERT_FILE);
      const key = readFileSync(KEY_FILE);
      createSecureContext({ cert, key });
      return { cert, key };
    } catch (e) {
      console.log(`[mail] сертификат не читается (${e.message}) — перегенерирую`);
    }
  }
  try {
    const forge = (await import('node-forge')).default;
    const keys = forge.pki.rsa.generateKeyPair(2048);
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = randomBytes(8).toString('hex');
    const now = new Date();
    cert.validity.notBefore = now;
    cert.validity.notAfter = new Date(now.getFullYear() + 10, now.getMonth(), now.getDate());
    const attrs = [{ name: 'commonName', value: MAIL_HOST }];
    cert.setSubject(attrs);
    cert.setIssuer(attrs);
    cert.sign(keys.privateKey, forge.md.sha256.create());
    const certPem = forge.pki.certificateToPem(cert);
    const keyPem = forge.pki.privateKeyToPem(keys.privateKey);
    mkdirSync(dirname(CERT_FILE), { recursive: true });
    writeFileSync(CERT_FILE, certPem);
    writeFileSync(KEY_FILE, keyPem);
    console.log(`[mail] сгенерирован self-signed сертификат ${MAIL_HOST} на 10 лет`);
    return { cert: Buffer.from(certPem), key: Buffer.from(keyPem) };
  } catch (e) {
    console.log(`[mail] TLS недоступен (сертификат не создан): ${e.message}`);
    return null;
  }
}

// ---------- доступ к ящикам и письмам ----------
// в mail_inbox.address хранится только локальная часть («russkie-umelcy»),
// а логин в Outlook — полный адрес: сопоставляем и так и так
export function getMailboxByAddress(address) {
  const a = String(address || '').toLowerCase().trim();
  if (!a) return null;
  try {
    return db.prepare('SELECT * FROM mail_inbox').all()
      .find((r) => String(r.address).toLowerCase() === a
        || String(r.address).toLowerCase() + '@' + MAIL_HOST === a) || null;
  } catch { return null; }
}

export function getMailboxByCompanyId(companyId) {
  try {
    return db.prepare('SELECT * FROM mail_inbox WHERE company_id = ?').get(companyId) || null;
  } catch { return null; }
}

// TLS поднят или нет (зависит от наличия сертификата)
export function mailTlsEnabled() { return !!TLS; }

// письма компании в порядке получения — это и есть INBOX
const inboxMessages = (companyId) => {
  try {
    return db.prepare('SELECT * FROM mail_inbox_log WHERE company_id = ? ORDER BY created_at, id').all(companyId);
  } catch { return []; }
};

const sentMessages = (companyId) => {
  try {
    return db.prepare('SELECT * FROM mail_sent WHERE company_id = ? ORDER BY created_at, id').all(companyId);
  } catch { return []; }
};

const flagsOf = (row) => String(row?.imap_flags || '').split(' ').filter(Boolean);
const setFlags = (rowId, flags) => {
  try { db.prepare('UPDATE mail_inbox_log SET imap_flags = ? WHERE id = ?').run(flags.join(' '), rowId); } catch { /* не критично */ }
};

// адрес ящика в базе хранится без домена — для заголовков и ENVELOPE дополняем
const fullBox = (addr) =>
  String(addr || '').includes('@') ? String(addr) : `${addr}@${MAIL_HOST}`;

// письмо в формате RFC822: минимальные заголовки + текст
function buildRfc822(row, boxAddress) {
  const d = new Date(row.created_at || Date.now());
  const dateStr = isNaN(d.getTime()) ? new Date().toUTCString() : d.toUTCString();
  const from = String(row.from_addr || '').includes('@') ? row.from_addr : `${row.from_addr || 'unknown'}@unknown`;
  return [
    `From: ${from}`,
    `To: ${fullBox(boxAddress)}`,
    `Subject: ${String(row.subject || '(без темы)').replace(/[\r\n]+/g, ' ')}`,
    `Date: ${dateStr}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    String(row.body || ''),
  ].join('\r\n');
}

// ---------- форматтеры IMAP-строк ----------
const NIL = 'NIL';
const quote = (s) => `"${String(s ?? '').replace(/(["\\])/g, '\\$1')}"`;
const singleAddr = (s) => {
  if (!s) return NIL;
  const [user, host] = String(s).split('@');
  return `((NIL NIL ${quote(user || '')} ${quote(host || '')} NIL))`;
};
const envelopeOf = (row, boxAddress) => {
  const d = new Date(row.created_at || Date.now());
  const dateStr = isNaN(d.getTime()) ? new Date().toUTCString() : d.toUTCString();
  const from = String(row.from_addr || '');
  return `(${quote(dateStr)} ${quote(row.subject || '')} ${singleAddr(from)} ${singleAddr(from)} ${singleAddr(fullBox(boxAddress))} ${NIL} ${NIL} ${NIL} ${NIL})`;
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const internalDate = (row) => {
  const d = new Date(row.created_at || Date.now());
  if (isNaN(d.getTime())) return '01-Jan-1970 00:00:00 +0300';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}-${MONTHS[d.getMonth()]}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} +0300`;
};

// аргументы команды: строки в кавычках, скобки отбрасываем
const splitArgs = (s) => {
  const args = [];
  let cur = '';
  let quoteCh = '';
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (quoteCh) {
      if (ch === '\\' && i + 1 < s.length) { cur += s[i + 1]; i += 2; continue; }
      if (ch === quoteCh) { quoteCh = ''; i++; continue; }
      cur += ch; i++; continue;
    }
    if (ch === '"' || ch === '(') { quoteCh = ch; i++; continue; }
    if (/\s/.test(ch)) { if (cur) { args.push(cur); cur = ''; } i++; continue; }
    cur += ch; i++;
  }
  if (cur) args.push(cur);
  return args;
};

// список fetch-элементов: «BODY.PEEK[]», «(FLAGS UID ENVELOPE)» → ['FLAGS','UID','ENVELOPE']
// элементы разделены пробелами; скобки (например, BODY[HEADER.FIELDS (FROM)]) учитываем
const parseFetchItems = (s) => {
  const body = String(s).trim().replace(/^\(/, '').replace(/\)$/, '');
  const items = [];
  let cur = '';
  let depth = 0;
  for (const ch of body) {
    if (ch === '(') { depth++; cur += ch; continue; }
    if (ch === ')') { depth--; cur += ch; continue; }
    if (/\s/.test(ch) && depth === 0) { if (cur.trim()) items.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) items.push(cur.trim());
  return items.map((it) => it.toUpperCase().replace(/\s+/g, ' ').trim());
};

// ---------- IMAP-сессия ----------
function handleImapConnection(sock0, tlsEnabled) {
  let sock = sock0; // может быть заменён на TLSSocket после STARTTLS
  let authed = null;   // { row: mail_inbox }
  let selected = null; // { name, readOnly, messages, sent }
  let buf = '';
  let literal = null;  // { tag, rest, need } — ждём {N}-литерал от клиента (APPEND)
  let idleTag = null;  // { tag } — ждём DONE в режиме IDLE
  let idleAuth = null; // { tag } — ждём base64-продолжение AUTHENTICATE
  let condstoreOn = false; // включён ли CONDSTORE через ENABLE
  if (process.env.IMAP_DEBUG) {
    console.log(`[imap conn] tls=${tlsEnabled} remote=${sock0.remoteAddress}:${sock0.remotePort} local=${sock0.localPort}`);
  }

  const write = (s) => { try { sock.write(Buffer.isBuffer(s) ? s : Buffer.from(s, 'utf8')); } catch { /* клиент отключился */ } };
  const send = (s) => {
    if (process.env.IMAP_DEBUG) console.log('[imap dbg] S: ' + String(s).slice(0, 160));
    write(s + '\r\n');
  };
  // ответ с литералом: строка с {N}, затем N байт данных, затем CRLF и закрывающая скобка
  const sendLiteral = (line, data) => {
    const dataBuf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    write(Buffer.concat([Buffer.from(line + '\r\n', 'utf8'), dataBuf, Buffer.from('\r\n)\r\n', 'utf8')]));
  };
  const done = (tag, status, text) => send(`${tag} ${status} ${text || 'completed'}`.trimEnd());

  // завершение AUTHENTICATE PLAIN: base64 «\0user\0pass»
  const finishAuth = (tag, b64) => {
    let user = '';
    let pass = '';
    try {
      const dec = Buffer.from(String(b64).trim(), 'base64').toString('utf8').split('\0');
      user = dec[1] || dec[0] || '';
      pass = dec[2] ?? '';
    } catch { /* пустой continue */ }
    const row = getMailboxByAddress(user);
    if (!row || !row.password_hash || !bcrypt.compareSync(String(pass), row.password_hash)) {
      return done(tag, 'NO', '[AUTHENTICATE] credentials rejected');
    }
    authed = { row };
    return done(tag, 'OK', '[AUTHENTICATE] login completed');
  };

  const caps = () => {
    const list = ['IMAP4rev1', 'LITERAL+', 'NAMESPACE', 'IDLE', 'CONDSTORE', 'AUTH=PLAIN'];
    if (!tlsEnabled) { list.push('STARTTLS'); if (TLS) list.push('LOGINDISABLED'); }
    return list.join(' ');
  };

  const loadMessages = (name) =>
    name === 'Sent' ? sentMessages(authed.row.company_id)
      : name === 'INBOX' ? inboxMessages(authed.row.company_id)
        : []; // Drafts/Trash/Junk — пустые, но существующие

  const respondSelect = (tag, name, readOnly) => {
    const messages = loadMessages(name);
    selected = { name, readOnly, messages, sent: name === 'Sent' };
    const n = messages.length;
    const unseen = messages.filter((m) => !flagsOf(m).includes('\\Seen')).length;
    send(`* ${n} EXISTS`);
    send('* 0 RECENT');
    send('* OK [UIDVALIDITY 1] UIDs valid');
    if (!readOnly) send('* FLAGS (\\Seen \\Deleted \\Answered \\Flagged \\Draft)');
    if (!readOnly) send('* OK [PERMANENTFLAGS (\\Seen \\Deleted \\Answered \\Flagged \\Draft) \\*] flags limited');
    send(`* OK [UNSEEN ${unseen + 1}] first unseen message`);
    send(`* OK [UIDNEXT ${n + 1}] next unique identifier`);
    send(`* OK [HIGHESTMODSEQ 1]`);
    done(tag, 'OK', `[${readOnly ? 'READ-ONLY' : 'READ-WRITE'}] ${name} selected`);
  };

  // выборка сообщений: «5», «1:3», «1,*», '*' (seq == uid в нашей модели)
  const pickMessage = (arg) => {
    const msgs = selected.messages;
    if (arg === '*') return { list: msgs.map((m, i) => ({ m, seq: i + 1 })) };
    if (/^\d+:\d+$/.test(arg) || arg === '1:*') {
      const [a, b] = arg.split(':');
      const from = Number(a);
      const to = b === '*' ? msgs.length : Number(b);
      const out = [];
      for (let i = from; i <= to && i <= msgs.length; i++) if (msgs[i - 1]) out.push({ m: msgs[i - 1], seq: i });
      return { list: out };
    }
    const i = Number(arg);
    if (!Number.isInteger(i) || i < 1 || i > msgs.length) return { err: 'NO Message does not exist' };
    return { list: [{ m: msgs[i - 1], seq: i }] };
  };

  const fetchItem = (item, m, seq) => {
    const flags = flagsOf(m);
    switch (item) {
      case 'FLAGS': return { text: `FLAGS (${flags.join(' ')})` };
      case 'UID': return { text: `UID ${seq}` };
      case 'RFC822.SIZE': case 'RFC822.TEXT':
        return { text: `RFC822.SIZE ${Buffer.byteLength(buildRfc822(m, authed.row.address), 'utf8')}` };
      case 'INTERNALDATE': return { text: `INTERNALDATE "${internalDate(m)}"` };
      case 'ENVELOPE': return { text: `ENVELOPE ${envelopeOf(m, authed.row.address)}` };
      case 'BODYSTRUCTURE': {
        const size = Buffer.byteLength(buildRfc822(m, authed.row.address), 'utf8');
        return { text: `BODYSTRUCTURE ("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" ${size} NIL NIL NIL NIL)` };
      }
      case 'BODY': case 'BODY[]': case 'BODY.PEEK[]': {
        const raw = buildRfc822(m, authed.row.address);
        const key = item === 'BODY' ? 'BODY' : 'BODY[]';
        if (key === 'BODY' && !flags.includes('\\Seen')) { flags.push('\\Seen'); setFlags(m.id, flags); }
        return { lit: `${key} {${Buffer.byteLength(raw, 'utf8')}}`, raw };
      }
      case 'BODY.PEEK[]<0': case 'BODY.PEEK[]<0.1024': {
        const raw = buildRfc822(m, authed.row.address);
        return { lit: `BODY[] {${Buffer.byteLength(raw, 'utf8')}}`, raw };
      }
      case 'TEXT': case 'TEXT[]': case 'TEXT[]<0': {
        const raw = String(m.body || '');
        const key = item === 'TEXT' ? 'TEXT' : 'TEXT[]';
        return { lit: `${key} {${Buffer.byteLength(raw, 'utf8')}}`, raw };
      }
      default: return null; // неизвестный элемент пропускаем молча
    }
  };

  const doFetch = (tag, seqArg, itemsArg, byUid) => {
    const picked = pickMessage(seqArg);
    if (picked.err) return done(tag, picked.err.split(' ')[0], picked.err.slice(3));
    const items = parseFetchItems(itemsArg);
    if (!items.length) return done(tag, 'BAD', 'Invalid fetch item list');
    let idx = 0;
    const step = () => {
      while (idx < picked.list.length) {
        const { m, seq } = picked.list[idx++];
        const parts = [];
        let lit = null;
        for (const item of items) {
          const r = fetchItem(item, m, seq);
          if (!r) continue;
          if (r.lit) { lit = r; break; } // литерал — последним (и доминирует формат ответа)
          parts.push(r.text);
        }
        const prefix = `* ${seq} FETCH (`;
        if (lit) {
          const head = parts.length
            ? `${prefix}${parts.join(' ')} ${lit.lit}`
            : `${prefix}${lit.lit}`;
          sendLiteral(head, lit.raw);
          continue; // следующий unfetch в следующем тике
        }
        send(`${prefix}${parts.join(' ')})`);
      }
      done(tag, 'OK', `${byUid ? 'UID ' : ''}FETCH completed`);
    };
    setTimeout(step, 0);
  };

  const doSearch = (tag, criteria) => {
    const c = String(criteria || 'ALL').trim().toUpperCase();
    let hit = () => true;
    if (c.startsWith('FROM ')) {
      const needle = c.slice(5).replace(/^"|"$/g, '').trim().toLowerCase();
      hit = (m) => String(m.from_addr || '').toLowerCase().includes(needle);
    } else if (c.startsWith('SUBJECT ')) {
      const needle = c.slice(8).replace(/^"|"$/g, '').trim().toLowerCase();
      hit = (m) => String(m.subject || '').toLowerCase().includes(needle);
    } else if (c === 'UNSEEN') {
      hit = (m) => !flagsOf(m).includes('\\Seen');
    } else if (c === 'SEEN') {
      hit = (m) => flagsOf(m).includes('\\Seen');
    } else if (c !== 'ALL') {
      return done(tag, 'BAD', 'Unsupported SEARCH criteria');
    }
    const nums = [];
    selected.messages.forEach((m, i) => { if (hit(m)) nums.push(i + 1); });
    send(`* SEARCH ${nums.join(' ')}`);
    done(tag, 'OK', 'SEARCH completed');
  };

  const doStore = (tag, seqArg, itemsArg, byUid, silent) => {
    const picked = pickMessage(seqArg);
    if (picked.err) return done(tag, picked.err.split(' ')[0], picked.err.slice(3));
    const spec = String(itemsArg).replace(/[()]/g, '');
    const ops = [];
    for (const m of spec.matchAll(/\+FLAGS\s+("[^"]*"|\S+)/gi)) ops.push({ on: true, tokens: m[1] });
    for (const m of spec.matchAll(/-FLAGS\s+("[^"]*"|\S+)/gi)) ops.push({ on: false, tokens: m[1] });
    if (!ops.length) return done(tag, 'BAD', 'Invalid STORE spec');
    for (const { m } of picked.list) {
      const flags = new Set(flagsOf(m));
      for (const op of ops) {
        for (const t of op.tokens.split(/\s+/)) {
          const clean = t.replace(/^\\+/, '');
          if (!clean || /^FLAGS$/i.test(clean)) continue;
          const f = '\\' + clean;
          if (op.on) flags.add(f); else flags.delete(f);
        }
      }
      setFlags(m.id, [...flags]);
      m.imap_flags = [...flags].join(' '); // обновляем и копию в текущей сессии
    }
    if (!silent) {
      for (const { m, seq } of picked.list) {
        send(`* ${seq} FETCH (FLAGS (${flagsOf(m).join(' ')}))`);
      }
    }
    done(tag, 'OK', `${byUid ? 'UID ' : ''}STORE completed`);
  };

  const doStatus = (tag, nameArg, itemsArg) => {
    const name = /sent/i.test(String(nameArg)) ? 'Sent' : 'INBOX';
    const messages = loadMessages(name);
    const want = String(itemsArg).toUpperCase().replace(/[()]/g, '');
    const parts = [];
    if (want.includes('MESSAGES')) parts.push(`MESSAGES ${messages.length}`);
    if (want.includes('UNSEEN') || want.includes('UNREAD')) parts.push(`UNSEEN ${messages.filter((m) => !flagsOf(m).includes('\\Seen')).length}`);
    if (want.includes('UIDNEXT')) parts.push(`UIDNEXT ${messages.length + 1}`);
    if (want.includes('UIDVALIDITY')) parts.push('UIDVALIDITY 1');
    if (!parts.length) parts.push(`MESSAGES ${messages.length}`);
    send(`* STATUS ${name} (${parts.join(' ')})`);
    done(tag, 'OK', 'STATUS completed');
  };

  const doAppend = (tag, nameArg, flagsArg, dateArg, raw) => {
    const name = /sent/i.test(String(nameArg)) ? 'Sent' : 'INBOX';
    const text = String(raw || '');
    const subj = (text.match(/^Subject:\s*(.*)$/im) || [])[1] || '';
    const from = (text.match(/^From:\s*(.*)$/im) || [])[1] || '';
    const bodyStart = text.search(/\r?\n\r?\n/);
    const body = bodyStart >= 0 ? text.slice(text.indexOf('\n', bodyStart) + 1) : text;
    if (name === 'Sent') {
      try {
        db.prepare(
          `INSERT INTO mail_sent (id, company_id, mail_inbox_id, from_addr, to_addr, subject, body, created_at, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(crypto.randomUUID(), authed.row.company_id, authed.row.id, from, authed.row.address,
          subj, body.slice(0, 20000), dateArg ? new Date(dateArg.replace(/"/g, '')).toISOString() : new Date().toISOString(), 'ok');
      } catch { /* не критично */ }
    }
    if (selected && selected.name === name) selected.messages = loadMessages(name);
    done(tag, 'OK', `[APPENDUID 1 ${selected?.messages.length ?? 0}] APPEND completed`);
  };

  const expungeDeleted = () => {
    if (!selected || selected.sent) return;
    const deleted = selected.messages.filter((m) => flagsOf(m).includes('\\Deleted'));
    for (const m of deleted) {
      try { db.prepare('DELETE FROM mail_inbox_log WHERE id = ?').run(m.id); } catch { /* пропускаем */ }
    }
    selected.messages = selected.messages.filter((m) => !flagsOf(m).includes('\\Deleted'));
  };

  const handleCommand = (preTag, line, literalData) => {
    if (process.env.IMAP_DEBUG) console.log('[imap dbg] C: ' + String(line).slice(0, 160));
    // продолжение AUTHENTICATE: base64-строка без тега
    if (idleAuth && (preTag === null || preTag === undefined || preTag === '')) {
      const t = idleAuth.tag;
      idleAuth = null;
      return finishAuth(t, line.trim());
    }
    // DONE в режиме IDLE приходит без тега
    if (idleTag && (preTag === null || preTag === undefined || preTag === '')) {
      const t = idleTag.tag;
      idleTag = null;
      return done(t, 'OK', 'IDLE terminated');
    }
    let tag;
    let rest;
    if (preTag !== null && preTag !== undefined && preTag !== '') {
      tag = preTag;
      rest = line;
    } else {
      const sp = line.search(/\s/);
      if (sp <= 0) { send('* BAD Invalid command'); return; }
      tag = line.slice(0, sp);
      rest = line.slice(sp + 1);
    }
    const cmdSp = rest.search(/\s/);
    const cmd = (cmdSp > 0 ? rest.slice(0, cmdSp) : rest).toUpperCase();
    const args = cmdSp > 0 ? rest.slice(cmdSp + 1) : '';
    void done;

    try {
      switch (cmd) {
        case 'CAPABILITY':
          send(`* CAPABILITY ${caps()}`);
          return done(tag, 'OK', 'CAPABILITY completed');
        case 'STARTTLS': {
          if (tlsEnabled || !TLS) return done(tag, 'BAD', 'STARTTLS not available');
          done(tag, 'OK', 'Begin TLS');
          try {
            const prev = sock;
            prev.removeAllListeners('data'); // иначе старый слушатель ест зашифрованные байты
            sock = new TLSSocket(prev, { isServer: true, cert: TLS.cert, key: TLS.key });
            sock.on('data', (c) => { console.log('[mail dbg] tls data: ' + JSON.stringify(c.toString('utf8').slice(0, 80))); feed(c.toString('utf8')); });
            sock.on('error', () => { /* клиент отключился */ });
          } catch (e) {
            console.log(`[mail] ошибка STARTTLS: ${e.message}`);
          }
          return;
        }
        case 'LOGIN': {
          const a = splitArgs(args);
          const row = getMailboxByAddress(a[0]);
          if (!row || !row.password_hash || !bcrypt.compareSync(a[1] || '', row.password_hash)) {
            return done(tag, 'NO', '[LOGIN] credentials rejected');
          }
          authed = { row };
          return done(tag, 'OK', '[LOGIN] login completed');
        }
        case 'NAMESPACE':
          send('* NAMESPACE (("" "/")) NIL NIL');
          return done(tag, 'OK', 'NAMESPACE completed');
        case 'AUTHENTICATE': {
          // PLAIN в двух формах: «AUTHENTICATE PLAIN <base64>» или вызов «+ » и base64 отдельной строкой
          const parts = splitArgs(args);
          if (!/^PLAIN$/i.test(parts[0] || '')) return done(tag, 'BAD', 'Only AUTHENTICATE PLAIN');
          if (parts[1]) return finishAuth(tag, parts[1]);
          send('+ ');
          idleAuth = { tag };
          return;
        }
        case 'LOGOUT':
          send('* BYE СтройCRM logging out');
          done(tag, 'OK', 'LOGOUT completed');
          return setTimeout(() => { try { sock.end(); } catch { /* уже закрыт */ } }, 50);
        case 'NOOP': case 'CHECK': case 'PING':
          return done(tag, 'OK', `${cmd} completed`);
        case 'LIST': case 'LSUB': {
          const name = splitArgs(args).pop() || '';
          if (name === '' || name === '"') {
            // корневой ящик: Outlook-прокси ждёт его в ответе
            if (cmd === 'LIST') send('* LIST (\\Noselect) "." ""');
            return done(tag, 'OK', `${cmd} completed`);
          }
          const want = name === '*' || name === '%'
            ? FOLDERS
            : FOLDERS.filter((f) => new RegExp(`^${f}$`, 'i').test(name.replace(/^["']|["']$/g, '')));
          for (const f of want) {
            const attrs = cmd === 'LSUB' ? '' : f === 'INBOX' ? '\\HasNoChildren' : '\\HasNoChildren';
            send(`* ${cmd} (${attrs}) "." ${quote(f)}`);
          }
          return done(tag, 'OK', `${cmd} completed`);
        }
        case 'SELECT': case 'EXAMINE': {
          if (!authed) return done(tag, 'NO', 'Not authenticated');
          const name = (splitArgs(args)[0] || 'INBOX').replace(/^["']|["']$/g, '');
          const folder = FOLDERS.find((f) => f.toLowerCase() === name.toLowerCase());
          if (!folder) return done(tag, 'NO', 'Mailbox does not exist');
          return respondSelect(tag, folder, cmd === 'EXAMINE');
        }
        case 'ENABLE':
          condstoreOn = /condstore/i.test(args);
          return done(tag, 'OK', 'ENABLE completed');
        case 'CREATE': case 'SUBSCRIBE': case 'UNSUBSCRIBE': case 'DELETE':
          return done(tag, 'OK', `${cmd} completed`);
        case 'STATUS': {
          if (!authed) return done(tag, 'NO', 'Not authenticated');
          const a = splitArgs(args);
          return doStatus(tag, a[0] || 'INBOX', a[1] || '(MESSAGES)');
        }
        case 'SEARCH': {
          if (!selected) return done(tag, 'NO', 'No mailbox selected');
          return doSearch(tag, args);
        }
        case 'UID': {
          const subSp = args.search(/\s/);
          const sub = (subSp > 0 ? args.slice(0, subSp) : args).toUpperCase();
          const subArgs = subSp > 0 ? args.slice(subSp + 1) : '';
          if (!selected && sub !== 'SEARCH') return done(tag, 'NO', 'No mailbox selected');
          if (sub === 'SEARCH') {
            if (!selected) return done(tag, 'NO', 'No mailbox selected');
            return doSearch(tag, subArgs);
          }
          if (sub === 'FETCH') {
            const s2 = subArgs.search(/\s/);
            return doFetch(tag, s2 > 0 ? subArgs.slice(0, s2) : subArgs, s2 > 0 ? subArgs.slice(s2 + 1) : '', true);
          }
          if (sub === 'STORE') {
            const s2 = subArgs.search(/\s/);
            return doStore(tag, s2 > 0 ? subArgs.slice(0, s2) : subArgs, s2 > 0 ? subArgs.slice(s2 + 1) : '', true, /\\SILENT/i.test(subArgs));
          }
          return done(tag, 'BAD', 'Unsupported UID command');
        }
        case 'FETCH': {
          if (!selected) return done(tag, 'NO', 'No mailbox selected');
          const s2 = args.search(/\s/);
          return doFetch(tag, s2 > 0 ? args.slice(0, s2) : args, s2 > 0 ? args.slice(s2 + 1) : '', false);
        }
        case 'STORE': {
          if (!selected) return done(tag, 'NO', 'No mailbox selected');
          const s2 = args.search(/\s/);
          return doStore(tag, s2 > 0 ? args.slice(0, s2) : args, s2 > 0 ? args.slice(s2 + 1) : '', false, /\\SILENT/i.test(args));
        }
        case 'APPEND': {
          if (!authed) return done(tag, 'NO', 'Not authenticated');
          const a = splitArgs(args);
          return doAppend(tag, a[0] || 'INBOX', a[1] || '', a[2] || '', literalData || '');
        }
        case 'EXPUNGE': {
          if (!selected) return done(tag, 'NO', 'No mailbox selected');
          expungeDeleted();
          return done(tag, 'OK', 'EXPUNGE completed');
        }
        case 'CLOSE':
          if (selected) expungeDeleted();
          selected = null;
          return done(tag, 'OK', 'CLOSE completed');
        case 'UNSELECT':
          selected = null;
          return done(tag, 'OK', 'UNSELECT completed');
        case 'IDLE':
          // ждём DONE от клиента, иначе Outlook считает сессиюbroken
          send('+ idling');
          idleTag = { tag };
          return;
        case 'DONE':
          if (idleTag) {
            const t = idleTag.tag;
            idleTag = null;
            return done(t, 'OK', 'IDLE terminated');
          }
          return done(tag, 'BAD', 'Not idling');
        default:
          return done(tag, 'BAD', `Unsupported command: ${cmd}`);
      }
    } catch (e) {
      return done(tag, 'NO', `error: ${e.message}`);
    }
  };

  // приём данных: разбор на строки, поддержка {N}-литералов в конце строки (APPEND)
  const feed = (text) => {
    if (process.env.IMAP_DEBUG) console.log('[imap raw] ' + JSON.stringify(String(text).slice(0, 200)));
    buf += text;
    for (;;) {
      if (literal) {
        const bufBuf = Buffer.from(buf, 'utf8');
        if (bufBuf.length < literal.need + 2) return; // ждём данные + CRLF
        const data = bufBuf.subarray(0, literal.need);
        buf = bufBuf.subarray(literal.need + 2).toString('utf8');
        const lit = literal;
        literal = null;
        handleCommand(lit.tag, lit.rest, data.toString('utf8'));
        continue;
      }
      const cut = buf.search(/\r?\n/);
      if (cut < 0) return;
      const line = buf.slice(0, cut);
      buf = buf.slice(cut + (buf[cut] === '\r' ? 2 : 1));
      if (!line.trim()) continue;
      const litMatch = line.match(/\{(\d+)\}\s*$/);
      if (litMatch) {
        // литерал следует за строкой команды: "tag APPEND Sent {123}"
        const litLine = line.slice(0, litMatch.index);
        const sp = litLine.search(/\s/);
        literal = {
          tag: sp > 0 ? litLine.slice(0, sp) : '',
          rest: sp > 0 ? litLine.slice(sp + 1) : litLine,
          need: Number(litMatch[1]),
        };
        continue;
      }
      handleCommand(null, line, null);
    }
  };

  send(`* OK ${MAIL_HOST} IMAP4rev1 СтройCRM ready`);
  sock.on('error', () => { /* клиент отключился */ });
  sock.on('data', (chunk) => feed(chunk.toString('utf8')));
}

// ---------- SMTP submission (587 STARTTLS / 465 TLS) ----------
// Нужен мастеру добавления учётной записи Outlook: он проверяет исходящий
// сервер и требует методы проверки подлинности. Отправка наружу — через реле.
const SMTP_PORT = 587;
const SMTPS_PORT = 465;

async function relayVia(host, fromAddr, toAddr, raw) {
  return new Promise((resolve) => {
    const s = netConnect({ host, port: 25 }, () => {});
    let buf = '';
    let stage = 0;
    const fail = (why) => { try { s.destroy(); } catch {} resolve(why); };
    const ok = () => { try { s.end(); } catch {} resolve(null); };
    const timeout = setTimeout(() => fail('timeout'), 20000);
    s.on('error', (e) => { clearTimeout(timeout); fail(e.message); });
    s.on('data', (d) => {
      buf += d.toString();
      for (;;) {
        const nl = buf.indexOf('\r\n');
        if (nl < 0) break;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        const code = Number(line.slice(0, 3));
        if (stage === 0) {
          if (code !== 220) return fail('greeting ' + line);
          stage = 1;
          s.write('EHLO ' + MAIL_HOST + '\r\n');
        } else if (stage === 1) {
          if (code === 250 && /^250 /.test(line)) { stage = 2; s.write(`MAIL FROM:<${fromAddr}>\r\n`); }
          else if (code === 250 && /^250-/.test(line)) { /* продолжение multiline-ответа EHLO */ }
          else return fail('ehlo ' + line);
        } else if (stage === 2) {
          if (code !== 250 && code !== 251) return fail('mail from ' + line);
          stage = 3;
          s.write(`RCPT TO:<${toAddr}>\r\n`);
        } else if (stage === 3) {
          if (code !== 250 && code !== 251) return fail('rcpt ' + line);
          stage = 4;
          s.write('DATA\r\n');
        } else if (stage === 4) {
          if (code !== 354) return fail('data ' + line);
          stage = 5;
          s.write(raw.replace(/^\./gm, '..') + '\r\n.\r\n');
        } else if (stage === 5) {
          if (code !== 250) return fail('accept ' + line);
          stage = 6;
          s.write('QUIT\r\n');
          clearTimeout(timeout);
          ok();
        }
      }
    });
  });
}

function handleSmtpConnection(sock0, tlsEnabled) {
  let sock = sock0;
  let tlsActive = tlsEnabled;
  let buf = '';
  let authed = null;   // { row: mail_inbox }
  let mailFrom = '';
  let rcpts = [];
  let dataMode = false;
  let dataLines = [];
  let authWait = '';   // 'user' | 'pass' при AUTH LOGIN

  const send = (s) => { try { sock.write(s + '\r\n'); } catch { /* клиент отключился */ } };
  const checkAuth = (user, pass) => {
    const row = getMailboxByAddress(user);
    if (!row || !row.password_hash || !bcrypt.compareSync(String(pass), row.password_hash)) return null;
    return row;
  };
  const finishData = () => {
    const raw = dataLines.join('\r\n');
    const head = raw.split(/\r\n\r\n|\n\n/)[0] || '';
    const get = (h) => {
      const m = head.match(new RegExp(`^${h}:\\s*(.+)$`, 'im'));
      return m ? m[1].trim() : '';
    };
    const to = get('To') || rcpts.join(', ');
    const subject = get('Subject') || '(без темы)';
    const body = raw.slice(raw.indexOf('\r\n\r\n') >= 0 ? raw.indexOf('\r\n\r\n') + 4 : raw.indexOf('\n\n') + 2);
    const id = randomUUID();
    db.prepare(
      'INSERT INTO mail_sent (id, company_id, mail_inbox_id, from_addr, to_addr, subject, body, created_at, status) VALUES (?,?,?,?,?,?,?,?,?)'
    ).run(
      id,
      authed?.row.company_id || '',
      authed?.row.id || '',
      mailFrom || authed?.row.address || '',
      to,
      subject.slice(0, 200),
      body.slice(0, 20000),
      new Date().toISOString(),
      'queued'
    );
    // релеим наружу в фоне; статус поменяем в mail_sent
    (async () => {
      const domains = [...new Set(String(to).replace(/[<>]/g, '').split(/[,;]\s*/).filter(Boolean).map((a) => (a.split('@')[1] || '').toLowerCase()).filter(Boolean))];
      let status = 'queued';
      for (const dom of domains) {
        let mxs = [];
        try {
          mxs = (await dns.promises.resolveMx(dom)).sort((a, b) => a.priority - b.priority).map((m) => m.exchange);
        } catch { /* нет MX */ }
        if (!mxs.length) {
          try { mxs = await dns.promises.resolve4(dom); } catch { /* нет A */ }
        }
        if (!mxs.length) { status = 'relay failed: no MX for ' + dom; continue; }
        let okErr = null;
        for (const host of mxs.slice(0, 2)) {
          const err = await relayVia(host, mailFrom || authed?.row.address || '', to, raw);
          if (!err) { okErr = null; break; }
          okErr = err;
        }
        status = okErr ? 'relay failed: ' + okErr : 'sent via ' + domains.join(',');
      }
      try { db.prepare('UPDATE mail_sent SET status = ? WHERE id = ?').run(status, id); } catch { /* не критично */ }
      console.log(`[mail] отправка ${id} → ${to}: ${status}`);
    })();
    send('250 OK queued');
    dataLines = [];
  };

  const processLine = (line) => {
    if (dataMode) {
      if (line === '.') { dataMode = false; finishData(); return; }
      dataLines.push(line.replace(/^\./, ''));
      return;
    }
    const up = line.toUpperCase();
    if (up.startsWith('EHLO') || up.startsWith('HELO')) {
      mailFrom = '';
      rcpts = [];
      const ext = tlsActive ? ['AUTH PLAIN LOGIN', 'SIZE 26214400'] : ['STARTTLS', 'AUTH PLAIN LOGIN', 'SIZE 26214400'];
      send('250-' + MAIL_HOST);
      for (const e of ext) send('250-' + e);
      send('250 END');
      return;
    }
    if (up === 'STARTTLS') {
      if (tlsActive || !TLS) return send('454 TLS not available');
      send('220 Ready to start TLS');
      try {
        const prev = sock;
        prev.removeAllListeners('data');
        sock = new TLSSocket(prev, { isServer: true, cert: TLS.cert, key: TLS.key });
        sock.on('data', (c) => feedSmtp(c.toString('utf8')));
        sock.on('error', () => { /* клиент отключился */ });
        tlsActive = true;
      } catch (e) {
        console.log(`[mail] ошибка STARTTLS SMTP: ${e.message}`);
      }
      return;
    }
    if (up.startsWith('AUTH PLAIN')) {
      const b64 = line.slice('AUTH PLAIN'.length).trim();
      let user = '';
      let pass = '';
      try {
        const dec = Buffer.from(b64, 'base64').toString('utf8').split('\0');
        user = dec[1] || dec[0] || '';
        pass = dec[2] ?? '';
      } catch { /* пустой */ }
      const row = checkAuth(user, pass);
      if (!row) return send('535 Not authenticated');
      authed = { row };
      return send('235 Authentication successful');
    }
    if (up === 'AUTH LOGIN') {
      authWait = 'user';
      send('334 ' + Buffer.from('Username:', 'utf8').toString('base64'));
      return;
    }
    if (authWait === 'user') {
      const user = Buffer.from(line.trim(), 'base64').toString('utf8');
      authWait = 'pass';
      send('334 ' + Buffer.from('Password:', 'utf8').toString('base64'));
      authWaitUser = user;
      return;
    }
    if (authWait === 'pass') {
      const pass = Buffer.from(line.trim(), 'base64').toString('utf8');
      authWait = '';
      const row = checkAuth(authWaitUser, pass);
      if (!row) return send('535 Not authenticated');
      authed = { row };
      return send('235 Authentication successful');
    }
    if (up.startsWith('MAIL FROM')) {
      if (!authed) return send('530 Authentication required');
      mailFrom = (line.match(/<([^>]*)>/) || [])[1] || authed.row.address + '@' + MAIL_HOST;
      rcpts = [];
      return send('250 OK');
    }
    if (up.startsWith('RCPT TO')) {
      if (!authed) return send('530 Authentication required');
      rcpts.push((line.match(/<([^>]*)>/) || [])[1] || '');
      return send('250 OK');
    }
    if (up === 'DATA') {
      if (!authed) return send('530 Authentication required');
      if (!mailFrom) mailFrom = authed.row.address + '@' + MAIL_HOST;
      if (!rcpts.length) return send('553 No recipients');
      dataMode = true;
      dataLines = [];
      return send('354 End data with <CR><LF>.<CR><LF>');
    }
    if (up.startsWith('RSET')) { mailFrom = ''; rcpts = []; dataMode = false; return send('250 OK'); }
    if (up.startsWith('NOOP')) return send('250 OK');
    if (up.startsWith('VRFY')) return send('252 Cannot verify');
    if (up.startsWith('QUIT')) { send('221 Bye'); return setTimeout(() => { try { sock.end(); } catch {} }, 50); }
    send('500 Unrecognized command');
  };

  let authWaitUser = '';
  const feedSmtp = (text) => {
    buf += text;
    for (;;) {
      const cut = buf.search(/\r?\n/);
      if (cut < 0) return;
      const line = buf.slice(0, cut);
      buf = buf.slice(cut + (buf[cut] === '\r' ? 2 : 1));
      if (dataMode || line.trim()) processLine(line);
    }
  };
  sock.on('error', () => { /* клиент отключился */ });
  sock.on('data', (c) => feedSmtp(c.toString('utf8')));
  send(`220 ${MAIL_HOST} ESMTP СтройCRM`);
}
export async function startMailServers() {
  TLS = await loadTls();

  const imap = createNetServer((sock) => {
    try { handleImapConnection(sock, false); }
    catch (e) { console.log(`[mail] IMAP-соединение: ${e.message}`); }
  });
  imap.on('error', (e) => console.log(`[mail] IMAP-сервер не запущен: ${e.message}`));
  imap.listen(IMAP_PORT, '0.0.0.0', () => console.log(`[mail] IMAP-сервер на порту ${IMAP_PORT}${TLS ? ' (+STARTTLS)' : ''}`));

  if (TLS) {
    const imaps = createTlsServer({ cert: TLS.cert, key: TLS.key }, (sock) => {
      try { handleImapConnection(sock, true); }
      catch (e) { console.log(`[mail] IMAPS-соединение: ${e.message}`); }
    });
    imaps.on('error', (e) => console.log(`[mail] IMAPS не запущен: ${e.message}`));
    imaps.listen(IMAPS_PORT, '0.0.0.0', () => console.log(`[mail] IMAPS (TLS) на порту ${IMAPS_PORT}`));
  }

  const smtp = createNetServer((sock) => {
    try { handleSmtpConnection(sock, false); }
    catch (e) { console.log(`[mail] SMTP-соединение: ${e.message}`); }
  });
  smtp.on('error', (e) => console.log(`[mail] SMTP-submission не запущен: ${e.message}`));
  smtp.listen(SMTP_PORT, '0.0.0.0', () => console.log(`[mail] SMTP submission на порту ${SMTP_PORT}${TLS ? ' (+STARTTLS)' : ''}`));

  if (TLS) {
    const smtps = createTlsServer({ cert: TLS.cert, key: TLS.key }, (sock) => {
      try { handleSmtpConnection(sock, true); }
      catch (e) { console.log(`[mail] SMTPS-соединение: ${e.message}`); }
    });
    smtps.on('error', (e) => console.log(`[mail] SMTPS не запущен: ${e.message}`));
    smtps.listen(SMTPS_PORT, '0.0.0.0', () => console.log(`[mail] SMTPS (TLS) на порту ${SMTPS_PORT}`));
  }
}