// Разовая проверка FCM: ключ сервис-аккаунта + токен устройства из БД.
import { readFileSync } from 'node:fs';
import { createSign } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const cfg = JSON.parse(readFileSync(new URL('./fcm-service-account.json', import.meta.url), 'utf8'));
const db = new DatabaseSync(new URL('../server/data/stroycrm.db', import.meta.url).pathname.replace(/^\//, '') || 'server/data/stroycrm.db');
const tokens = db
  .prepare("SELECT token FROM device_tokens WHERE user_username='ivanov' AND token != 'test-device-token-123'")
  .all();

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

const tr = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: `${header}.${claim}.${sig}`,
  }),
});
const td = await tr.json();
console.log('oauth:', td.access_token ? 'OK' : JSON.stringify(td));
if (!td.access_token) process.exit(1);

for (const { token } of tokens) {
  const r = await fetch(
    `https://fcm.googleapis.com/v1/projects/${cfg.project_id}/messages:send`,
    {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + td.access_token, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: { token, notification: { title: 'СтройCRM', body: 'Прямая проверка FCM' }, android: { priority: 'high' } },
      }),
    }
  );
  console.log('fcm:', r.status, await r.text());
}