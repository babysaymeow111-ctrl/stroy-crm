// Выпуск сертификата Let's Encrypt для stroycrm-pro.ru (способ DNS-01).
// Не требует открытого порта: нужно лишь добавить TXT-запись в панели reg.ru.
//
// Запуск:  node deploy/issue-cert.mjs
// Скрипт напечатает TXT-значение, подождёт, пока запись появится в DNS,
// и сохранит сертификат в deploy/certs/{privkey.pem,fullchain.pem}.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resolver } from 'node:dns/promises';
import { randomBytes } from 'node:crypto';

const require = createRequire(import.meta.url);
const acme = require('acme-client');

const __dirname = dirname(fileURLToPath(import.meta.url));
const ACME_DIR = join(__dirname, 'acme');
const CERT_DIR = join(__dirname, 'certs');
mkdirSync(ACME_DIR, { recursive: true });
mkdirSync(CERT_DIR, { recursive: true });

const DOMAIN = 'stroycrm-pro.ru';
const SUBJECTS = [DOMAIN, `www.${DOMAIN}`, `admin.${DOMAIN}`];
const resolver = new Resolver();
resolver.setServers(['1.1.1.1', '8.8.8.8']);

async function txtValues(host) {
  try {
    const records = await resolver.resolveTxt(host);
    return records.map((r) => r.join(''));
  } catch {
    return [];
  }
}

// ключ аккаунта храним между запусками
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

const cert = await client.auto({
  csr,
  termsOfServiceAgreed: true,
  challengePriority: ['dns-01'],
  // Внутреннюю проверку challenge отключаем: она резолвит TXT сама и сразу
  // падает, не дожидаясь, пока вы добавите запись. Вместо этого ждём появления
  // записи прямо в challengeCreateFn().
  skipChallengeVerification: true,
  challengeCreateFn: async (authz, challenge, keyAuthorization) => {
    if (challenge.type !== 'dns-01') throw new Error('ожидался dns-01');
    const name = authz.identifier.value;
    const host = `_acme-challenge.${name}`;
    console.log('');
    console.log('=== ДОБАВЬТЕ TXT-ЗАПИСЬ В ПАНЕЛИ reg.ru ===');
    console.log(`Хост:    ${host}`);
    console.log(`Тип:     TXT`);
    console.log(`Значение: ${keyAuthorization}`);
    console.log(`TTL:     60`);
    console.log('==========================================');
    console.log('Жду появления записи в DNS (до 10 минут)...');
    const deadline = Date.now() + 10 * 60 * 1000;
    for (;;) {
      const values = await txtValues(host);
      if (values.includes(keyAuthorization)) {
        console.log(`TXT-запись для ${name} найдена, продолжаю...`);
        break;
      }
      if (Date.now() > deadline) throw new Error(`TXT-запись для ${name} не появилась за 10 минут`);
      console.log(`ожидаю DNS для ${name}... (записей: ${values.length})`);
      await new Promise((r) => setTimeout(r, 10_000));
    }
  },
  challengeRemoveFn: async () => {},
});

writeFileSync(join(CERT_DIR, 'privkey.pem'), privateKey);
writeFileSync(join(CERT_DIR, 'fullchain.pem'), Array.isArray(cert) ? cert.join('\n') : cert);
console.log(`Сертификат сохранён: ${CERT_DIR}`);