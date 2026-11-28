import { Env, fail, hmac, sameOrigin, verifyPassword } from './core';

const ASID = 'asid', HOURS = 8, B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const secure = (req: Request) => (new URL(req.url).protocol === 'https:' ? '; Secure' : '');

// ---- TOTP (RFC 6238, SHA-1, 6 цифр, 30 с) ----
function b32decode(s: string) {
  let bits = 0, val = 0; const out: number[] = [];
  for (const ch of s.replace(/[\s=-]/g, '').toUpperCase()) {
    const i = B32.indexOf(ch); if (i < 0) throw new Error('bad_base32');
    val = (val << 5) | i; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; val &= (1 << bits) - 1; }
  }
  return new Uint8Array(out);
}
export async function totp(secret: string, counter: number) {
  const key = await crypto.subtle.importKey('raw', b32decode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const buf = new ArrayBuffer(8), dv = new DataView(buf);
  dv.setUint32(0, Math.floor(counter / 2 ** 32)); dv.setUint32(4, counter >>> 0);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, buf)), o = h[19] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1_000_000).padStart(6, '0');
}
export async function verifyTotp(secret: string, code: string, now = Date.now()) {
  const c = Math.floor(now / 30000); let ok = false;
  for (const d of [-1, 0, 1]) if ((await totp(secret, c + d)) === code) ok = true;
  return ok;
}

// ---- вхід: електронна пошта і пароль задаються лише як хеші у змінних Cloudflare ----
export async function checkAdminCredentials(env: Env, email: string, password: string, code: string) {
  const e = await verifyPassword(email.trim().toLowerCase(), env.ADMIN_EMAIL_HASH ?? null);
  const p = await verifyPassword(password, env.ADMIN_PASSWORD_HASH ?? null);
  let t = true;
  if (env.ADMIN_TOTP_SECRET) { try { t = /^\d{6}$/.test(code) && (await verifyTotp(env.ADMIN_TOTP_SECRET, code)); } catch { t = false; } }
  return e && p && t; // усі перевірки виконуються завжди, щоб не видавати, що саме було невірним
}
export const adminConfigured = (env: Env) => !!(env.ADMIN_EMAIL_HASH && env.ADMIN_PASSWORD_HASH);

const sid = (req: Request) => (req.headers.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(ASID + '='))?.slice(ASID.length + 1);
export const ipHash = async (env: Env, req: Request) => (await hmac(env.SESSION_SECRET, 'ip:' + (req.headers.get('cf-connecting-ip') ?? 'local'))).slice(0, 16);

export async function startAdminSession(env: Env, req: Request) {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const token = [...raw].map((x) => x.toString(16).padStart(2, '0')).join('');
  await env.DB.prepare('INSERT INTO admin_sessions (token_hash,expires_at,user_agent,ip_hash) VALUES (?,?,?,?)')
    .bind(await hmac(env.SESSION_SECRET, 'admin:' + token), new Date(Date.now() + HOURS * 3600e3).toISOString(), (req.headers.get('user-agent') ?? '').slice(0, 200), await ipHash(env, req)).run();
  return `${ASID}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${HOURS * 3600}${secure(req)}`;
}
export async function currentAdminHash(env: Env, req: Request) { const t = sid(req); return t ? hmac(env.SESSION_SECRET, 'admin:' + t) : null; }
export async function endAdminSession(env: Env, req: Request) {
  const h = await currentAdminHash(env, req);
  if (h) await env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash=?').bind(h).run();
  return `${ASID}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure(req)}`;
}
// Повертає Response із помилкою або null, якщо адмін авторизований. Для змін також потрібні same-origin і заголовок X-Requested-With: admin.
export async function requireAdmin(env: Env, req: Request, mutating: boolean): Promise<Response | null> {
  if (mutating && (!sameOrigin(req) || req.headers.get('x-requested-with') !== 'admin')) return fail('forbidden', 403);
  const h = await currentAdminHash(env, req);
  if (!h) return fail('unauthorized', 401);
  const row = await env.DB.prepare("SELECT 1 AS x FROM admin_sessions WHERE token_hash=? AND expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')").bind(h).first();
  return row ? null : fail('unauthorized', 401);
}
export async function logAdmin(env: Env, req: Request, event: string, ok: boolean) {
  await env.DB.prepare('INSERT INTO admin_log (event,ok,ip_hash,user_agent) VALUES (?,?,?,?)').bind(event, ok ? 1 : 0, await ipHash(env, req), (req.headers.get('user-agent') ?? '').slice(0, 200)).run();
}
export const audit = (env: Env, action: string, entity: string, id: string | number, meta?: unknown) =>
  env.DB.prepare('INSERT INTO audit_log (actor_user_id,action,entity,entity_id,meta) VALUES (NULL,?,?,?,?)').bind('admin.' + action, entity, String(id), meta ? JSON.stringify(meta).slice(0, 1500) : null).run();
