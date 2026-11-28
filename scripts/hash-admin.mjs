#!/usr/bin/env node
// Генерує хеші для входу в адмінку (і, за бажанням, секрет двофакторного коду).
//   node scripts/hash-admin.mjs            -> запитає пошту й пароль, виведе ADMIN_EMAIL_HASH і ADMIN_PASSWORD_HASH
//   node scripts/hash-admin.mjs --totp     -> додатково згенерує ADMIN_TOTP_SECRET і посилання для додатка-автентифікатора
// Самі пошта й пароль ніде не зберігаються: у Cloudflare потрапляють лише хеші.
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import readline from 'node:readline';

const ITER = 100000; // максимум для PBKDF2 у Cloudflare Workers
const hash = (v) => { const salt = randomBytes(16); return `pbkdf2$${ITER}$${salt.toString('base64')}$${pbkdf2Sync(v, salt, ITER, 32, 'sha256').toString('base64')}`; };
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32 = (buf) => { let bits = 0, val = 0, out = ''; for (const x of buf) { val = (val << 8) | x; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } val &= (1 << bits) - 1; } if (bits) out += B32[(val << (5 - bits)) & 31]; return out; };

function ask(q, hidden) {
  return new Promise((res) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) { rl._writeToOutput = (s) => { if (s.includes(q)) process.stdout.write(s); }; }
    rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); res(a); });
  });
}
const email = (process.env.ADMIN_EMAIL ?? (await ask('E-mail адміна: '))).trim().toLowerCase();
const pass = process.env.ADMIN_PASSWORD ?? (await ask('Пароль адміна (не менше 12 символів): ', true));
if (!/^\S+@\S+\.\S+$/.test(email)) { console.error('Некоректна пошта.'); process.exit(1); }
if (pass.length < 12) { console.error('Пароль закороткий: потрібно щонайменше 12 символів.'); process.exit(1); }
console.log('\nДодайте як Secrets у Cloudflare Pages (Production і Preview):\n');
console.log('ADMIN_EMAIL_HASH=' + hash(email));
console.log('ADMIN_PASSWORD_HASH=' + hash(pass));
if (process.argv.includes('--totp')) {
  const secret = b32(randomBytes(20));
  console.log('ADMIN_TOTP_SECRET=' + secret);
  console.log('\nДодайте цей секрет у застосунок-автентифікатор (Google Authenticator, 1Password, Authy):');
  console.log(`otpauth://totp/BookingApp%20admin?secret=${secret}&issuer=BookingApp`);
}
console.log('\nКоманда для кожного значення:  npx wrangler pages secret put ADMIN_PASSWORD_HASH --project-name booking-app');
