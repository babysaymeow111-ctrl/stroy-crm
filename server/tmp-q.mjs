import { db } from './db.js';
const c = db.prepare('SELECT id FROM companies WHERE name = ?').get('Русские умельцы');
console.log('companyId:', c && c.id);
if (c) console.log(JSON.stringify(db.prepare('SELECT username, role, platform_admin FROM users WHERE company_id = ?').all(c.id)));
