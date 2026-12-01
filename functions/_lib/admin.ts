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
// Спершу власник зі змінних, потім адміни з бази (admins). adminId: null для власника. Усі перевірки виконуються завжди, щоб не видавати, що саме було невірним.
export async function checkAdminCredentials(env: Env, email: string, password: string, code: string): Promise<{ ok: boolean; adminId: number | null }> {
  const mail = email.trim().toLowerCase(), okCode = async (secret: string | null | undefined) => { if (!secret) return true; try { return /^\d{6}$/.test(code) && (await verifyTotp(secret, code)); } catch { return false; } };
  const e = await verifyPassword(mail, env.ADMIN_EMAIL_HASH ?? null), p = await verifyPassword(password, env.ADMIN_PASSWORD_HASH ?? null), t = await okCode(env.ADMIN_TOTP_SECRET);
  if (e && p && t) return { ok: true, adminId: null };
  const a = await env.DB.prepare('SELECT id,password_hash,totp_secret FROM admins WHERE email=? AND disabled=0').bind(mail).first<{ id: number; password_hash: string; totp_secret: string | null }>();
  const ap = await verifyPassword(password, a?.password_hash ?? null), at = await okCode(a?.totp_secret);
  return a && ap && at ? { ok: true, adminId: a.id } : { ok: false, adminId: null };
}
export const adminConfigured = (env: Env) => !!(env.ADMIN_EMAIL_HASH && env.ADMIN_PASSWORD_HASH);

const sid = (req: Request) => (req.headers.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(ASID + '='))?.slice(ASID.length + 1);
export const ipHash = async (env: Env, req: Request) => (await hmac(env.SESSION_SECRET, 'ip:' + (req.headers.get('cf-connecting-ip') ?? 'local'))).slice(0, 16);

export async function startAdminSession(env: Env, req: Request, adminId: number | null = null) {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const token = [...raw].map((x) => x.toString(16).padStart(2, '0')).join('');
  await env.DB.prepare('INSERT INTO admin_sessions (token_hash,expires_at,user_agent,ip_hash,admin_id) VALUES (?,?,?,?,?)')
    .bind(await hmac(env.SESSION_SECRET, 'admin:' + token), new Date(Date.now() + HOURS * 3600e3).toISOString(), (req.headers.get('user-agent') ?? '').slice(0, 200), await ipHash(env, req), adminId).run();
  return `${ASID}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${HOURS * 3600}${secure(req)}`;
}
export async function currentAdminHash(env: Env, req: Request) { const t = sid(req); return t ? hmac(env.SESSION_SECRET, 'admin:' + t) : null; }
export async function endAdminSession(env: Env, req: Request) {
  const h = await currentAdminHash(env, req);
  if (h) await env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash=?').bind(h).run();
  return `${ASID}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure(req)}`;
}
// Хто зараз в адмінці: власник зі змінних (id=null) або адмін із бази. Вимкнений адмін втрачає доступ одразу, навіть із чинною сесією.
export interface AdminWho { id: number | null; email: string; name: string; role: 'owner' | 'manager' }
export async function adminWho(env: Env, req: Request): Promise<AdminWho | null> {
  const h = await currentAdminHash(env, req); if (!h) return null;
  const row = await env.DB.prepare("SELECT s.admin_id,a.email,a.name,a.role,a.disabled FROM admin_sessions s LEFT JOIN admins a ON a.id=s.admin_id WHERE s.token_hash=? AND s.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')")
    .bind(h).first<{ admin_id: number | null; email: string | null; name: string | null; role: 'owner' | 'manager' | null; disabled: number | null }>();
  if (!row) return null;
  if (row.admin_id == null) return { id: null, email: 'owner', name: 'Власник', role: 'owner' };
  return row.email && row.role && !row.disabled ? { id: row.admin_id, email: row.email, name: row.name ?? row.email, role: row.role } : null;
}
// Для змін також потрібні same-origin і заголовок X-Requested-With: admin.
export async function requireAdminWho(env: Env, req: Request, mutating: boolean): Promise<{ res: Response; who?: undefined } | { who: AdminWho; res?: undefined }> {
  if (mutating && (!sameOrigin(req) || req.headers.get('x-requested-with') !== 'admin')) return { res: fail('forbidden', 403) };
  const who = await adminWho(env, req);
  return who ? { who } : { res: fail('unauthorized', 401) };
}
export async function requireAdmin(env: Env, req: Request, mutating: boolean): Promise<Response | null> { return (await requireAdminWho(env, req, mutating)).res ?? null; }
// Випадковий пароль без схожих символів і секрет 2FA (base32) для нових адмінів
export function randomPassword(n = 16) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'; let out = '';
  while (out.length < n) for (const b of crypto.getRandomValues(new Uint8Array(n * 2))) if (b < 228 && out.length < n) out += A[b % A.length]; // 228 = 57*4: без зміщення
  return out;
}
export function newTotpSecret() {
  let bits = 0, val = 0, out = '';
  for (const b of crypto.getRandomValues(new Uint8Array(20))) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } val &= (1 << bits) - 1; }
  return out;
}
export async function logAdmin(env: Env, req: Request, event: string, ok: boolean) {
  await env.DB.prepare('INSERT INTO admin_log (event,ok,ip_hash,user_agent) VALUES (?,?,?,?)').bind(event, ok ? 1 : 0, await ipHash(env, req), (req.headers.get('user-agent') ?? '').slice(0, 200)).run();
}
export const audit = (env: Env, action: string, entity: string, id: string | number, meta?: unknown) =>
  env.DB.prepare('INSERT INTO audit_log (actor_user_id,action,entity,entity_id,meta) VALUES (NULL,?,?,?,?)').bind('admin.' + action, entity, String(id), meta ? JSON.stringify(meta).slice(0, 1500) : null).run();
