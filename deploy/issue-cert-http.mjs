// Выпуск сертификата Let's Encrypt способом HTTP-01 (без TXT-записей).
// Файлы challenge кладутся в tools\certs\acme — их раздаёт Express-сервер
// по пути /.well-known/acme-challenge на всех именах домена.
//
// Запуск:  node deploy/issue-cert-http.mjs
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const acme = require('acme-client');

const __dirname = dirname(fileURLToPath(import.meta.url));
const CERT_DIR = join(__dirname, 'certs');
// папка, которую раздает сервер: Workspace\tools\certs\acme
const WEB_DIR = join(__dirname, '..', '..', 'tools', 'certs', 'acme');
const ACME_DIR = join(__dirname, 'acme');
mkdirSync(ACME_DIR, { recursive: true });
mkdirSync(WEB_DIR, { recursive: true });

const DOMAIN = 'stroycrm-pro.ru';
const SUBJECTS = [DOMAIN, `www.${DOMAIN}`, `admin.${DOMAIN}`];

// ключ аккаунт храним между запусками (тот же, что у issue-cert.mjs)
const accountKeyPath = join(ACME_DIR, 'account.key.pem');
let accountKey;
if (existsSync(accountKeyPath)) {
  accountKey = readFileSync(accountKeyPath, 'utf8');
} else {
  accountKey = await acme.crypto.createPrivateKey();
  writeFileSync(accountKeyPath, accountKey);
}

const client = new acme.Client({
  directoryUrl: acme.directory.letsencrypt.production,
  accountKey: String(accountKey),
});

const [privateKey, csr] = await acme.crypto.createCsr({
  commonName: DOMAIN,
  altNames: SUBJECTS,
});

// HTTP-01: пишем файл токена в раздаваемую сервером папку
const challengeCreateFn = async (authz, challenge, keyAuthorization) => {
  const file = join(WEB_DIR, challenge.token);
  writeFileSync(file, keyAuthorization);
  console.log(`challenge записан: ${file}`);
};
const challengeRemoveFn = async (_authz, challenge) => {
  const file = join(WEB_DIR, challenge.token);
  if (existsSync(file)) { try { require('node:fs').unlinkSync(file); } catch { /* пусто */ } }
};

const cert = await client.auto({
  csr,
  termsOfServiceAgreed: true,
  challengePriority: ['http-01'],
  challengeCreateFn,
  challengeRemoveFn,
});

writeFileSync(join(CERT_DIR, 'privkey.pem'), privateKey);
writeFileSync(join(CERT_DIR, 'fullchain.pem'), Array.isArray(cert) ? cert.join('\n') : cert);
console.log(`Сертификат выпущен: ${CERT_DIR} (имена: ${SUBJECTS.join(', ')})`);