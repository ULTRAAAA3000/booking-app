import { Env, json, fail, ready, sameOrigin, EMAIL, PHONE, isDate, nights, kyivToday, likeSql, quote, hashPassword, verifyPassword } from '../../_lib/core';
import { rateLimit, captchaOn } from '../../_lib/guard';
import { syncProperty } from '../../_lib/ical';
import { adminConfigured, checkAdminCredentials, startAdminSession, endAdminSession, requireAdminWho, logAdmin, audit as auditRaw, currentAdminHash, randomPassword, newTotpSecret } from '../../_lib/admin';

type B = Record<string, unknown>;
const BAD = Symbol('bad');
type V = (v: unknown) => unknown;
const int = (min: number, max: number, nullable = false): V => (v) => { if (nullable && (v === null || v === '' || v === undefined)) return null; const n = Number(v); return v !== '' && v !== null && Number.isInteger(n) && n >= min && n <= max ? n : BAD; };
const num = (min: number, max: number, nullable = false): V => (v) => { if (nullable && (v === null || v === '' || v === undefined)) return null; const n = Number(v); return v !== '' && v !== null && Number.isFinite(n) && n >= min && n <= max ? n : BAD; };
const txt = (min: number, max: number, nullable = false): V => (v) => { if (v == null || v === '') return min > 0 ? BAD : nullable ? null : ''; if (typeof v !== 'string') return BAD; const t = v.trim(); return t.length >= min && t.length <= max ? (t === '' && nullable ? null : t) : BAD; };
const rx = (r: RegExp): V => (v) => (typeof v === 'string' && r.test(v.trim()) ? v.trim() : BAD);
const flag: V = (v) => (v ? 1 : 0);
const oneOf = (...o: string[]): V => (v) => (typeof v === 'string' && o.includes(v) ? v : BAD);
const TIME = rx(/^([01]\d|2[0-3]):[0-5]\d$/);
const PROP: Record<string, V> = {
  title: txt(1, 120), slug: rx(/^(?=.{2,80}$)[a-z0-9]+(?:-[a-z0-9]+)*$/), region_id: int(1, 1e9), type: rx(/^[a-z0-9_-]{2,30}$/), short_desc: txt(0, 200, true), description: txt(0, 5000, true),
  max_guests: int(1, 50), bedrooms: int(0, 50, true), beds: int(0, 50, true), bathrooms: int(0, 50, true), area_m2: int(0, 10000, true), address: txt(0, 200, true),
  lat: num(-90, 90, true), lng: num(-180, 180, true), check_in_time: TIME, check_out_time: TIME, min_nights: int(1, 365), max_nights: int(1, 365, true),
  host_name: txt(0, 80, true), is_published: flag, featured: flag, featured_order: int(0, 100000),
  discount_week_pct: int(0, 90), discount_month_pct: int(0, 90), cancel_free_days: int(0, 60), cancel_fee_pct: int(0, 100),
};
// Збирає SET-частину з дозволених полів; при помилці повертає код 'invalid_<поле>'.
function collect(b: B, spec: Record<string, V>): { sets: string[]; vals: unknown[] } | string {
  const sets: string[] = [], vals: unknown[] = [];
  for (const k of Object.keys(spec)) if (k in b) { const v = spec[k](b[k]); if (v === BAD) return 'invalid_' + k; sets.push(`${k}=?`); vals.push(v); }
  if ('price' in b) { const v = num(0, 1e7)(b.price); if (v === BAD) return 'invalid_price'; sets.push('price_minor=?'); vals.push(Math.round((v as number) * 100)); }
  return { sets, vals };
}
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const page = (q: URLSearchParams, def = 30) => ({ limit: Math.min(Math.max(Number(q.get('limit')) || def, 1), 100), offset: Math.max(Number(q.get('offset')) || 0, 0) });
const IMG: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const sniff = (u: Uint8Array) => (u[0] === 0xff && u[1] === 0xd8 && u[2] === 0xff ? 'image/jpeg' : u[0] === 0x89 && u[1] === 0x50 && u[2] === 0x4e && u[3] === 0x47 ? 'image/png' : u[0] === 0x52 && u[1] === 0x49 && u[2] === 0x46 && u[3] === 0x46 && u[8] === 0x57 && u[9] === 0x45 && u[10] === 0x42 && u[11] === 0x50 ? 'image/webp' : '');

async function readBody(req: Request): Promise<B | null> {
  try { const t = await req.text(); if (t.length > 100_000) return null; if (!t) return {}; const v = JSON.parse(t); return v && typeof v === 'object' ? v : null; } catch { return null; }
}

export const onRequest: PagesFunction<Env, 'path'> = async ({ env, request, params }) => {
  const bad = ready(env); if (bad) return bad;
  const seg = (Array.isArray(params.path) ? params.path : [params.path ?? '']).filter(Boolean);
  const m = request.method, [a, id, c, d] = seg;
  const key = `${m} ${a ?? ''}${id ? '/:id' : ''}${c ? '/' + c : ''}${d ? '/' + d : ''}`;
  const q = new URL(request.url).searchParams, db = env.DB;

  // ---------- вхід / вихід (без сесії) ----------
  if (key === 'POST login') {
    if (!sameOrigin(request)) return fail('forbidden', 403);
    if (!adminConfigured(env)) return fail('admin_not_configured', 503);
    const rl = (await rateLimit(env, request, 'admin_login', 5, 600)) ?? (await rateLimit(env, request, 'admin_login_all', 20, 3600, 'all'));
    if (rl) { await logAdmin(env, request, 'login_blocked', false); return rl; }
    const b = await readBody(request); if (!b) return fail('invalid_body');
    const cred = await checkAdminCredentials(env, String(b.email ?? ''), String(b.password ?? ''), String(b.code ?? '').trim());
    await logAdmin(env, request, 'login', cred.ok);
    if (!cred.ok) { await new Promise((r) => setTimeout(r, 500)); return fail('invalid_credentials', 401); }
    if (cred.adminId != null) await env.DB.prepare(`UPDATE admins SET last_login_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`).bind(cred.adminId).run();
    return json({ ok: true, totp: !!env.ADMIN_TOTP_SECRET }, 200, { 'set-cookie': await startAdminSession(env, request, cred.adminId) });
  }
  if (key === 'POST logout') return json({ ok: true }, 200, { 'set-cookie': await endAdminSession(env, request) });

  // ---------- далі лише для адміна ----------
  const mutating = m !== 'GET' && m !== 'HEAD';
  const ra = await requireAdminWho(env, request, mutating); if (ra.res) return ra.res;
  const who = ra.who;
  if (key === 'GET me') return json({ ok: true, role: who.role, email: who.email, name: who.name, env_owner: who.id == null });
  if (who.role !== 'owner' && (a === 'admins' || a === 'security' || a === 'sessions')) return fail('forbidden', 403); // адміни, безпека й сесії лише для власника
  // у журнал дій потрапляє, хто саме зробив зміну (by)
  const audit = (e: Env, action: string, entity: string, id: string | number, meta?: unknown) => auditRaw(e, action, entity, id, { by: who.email, ...(meta && typeof meta === 'object' ? meta : meta === undefined ? {} : { meta }) });

  const isUpload = key === 'POST properties/:id/photos' || key === 'POST properties/:id/photos/thumb';
  let b: B = {};
  if (mutating && !isUpload) { const x = await readBody(request); if (!x) return fail('invalid_body'); b = x; }
  const n = Number(id);
  const recalc = (pid: number) => db.prepare(`UPDATE properties SET rating_avg=COALESCE((SELECT ROUND(AVG(rating),2) FROM reviews WHERE property_id=?1 AND is_published=1),0),
    rating_count=(SELECT COUNT(*) FROM reviews WHERE property_id=?1 AND is_published=1) WHERE id=?1`).bind(pid);
  const bkFilter = () => { // фільтр бронювань: спільний для списку й експорту
    const w: string[] = [], v: unknown[] = [], s = (q.get('q') ?? '').trim();
    if (q.get('status')) { w.push('b.status=?'); v.push(q.get('status')); }
    if (q.get('property')) { w.push('b.property_id=?'); v.push(Number(q.get('property'))); }
    if (q.get('from') && isDate(q.get('from') ?? '')) { w.push('b.check_out>=?'); v.push(q.get('from')); }
    if (q.get('to') && isDate(q.get('to') ?? '')) { w.push('b.check_in<=?'); v.push(q.get('to')); }
    { const f = likeSql(['b.guest_name', 'b.guest_email', 'b.guest_phone', 'u.name', 'u.email', 'upper(b.id)'], s); if (f) { w.push(f.sql); v.push(...f.vals); } }
    return { wh: w.length ? 'WHERE ' + w.join(' AND ') : '', v };
  };
  // CSV для Excel: роздільник «;» (українська локаль), BOM для кирилиці; клітинки, що починаються з =, @ чи схожі на формулу, екрануються апострофом
  const csv = (name: string, head: string[], rows: unknown[][]) => {
    const cell = (x: unknown) => { let s = x == null ? '' : String(x); if (/^[=@\t\r]/.test(s) || /^[+-][^\d\s()-]/.test(s)) s = "'" + s; return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    return new Response('\uFEFF' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}-${kyivToday()}.csv"`, 'cache-control': 'no-store' } });
  };
  const uah = (m: number) => (m / 100).toFixed(2).replace('.', ',');
  const photoUrl = "COALESCE(url,'/img/'||r2_key)", thumbUrl = `CASE WHEN thumb_key IS NOT NULL THEN '/img/'||thumb_key ELSE ${photoUrl} END`;
  const bkSelect = `SELECT b.id,substr(upper(b.id),1,8) AS ref,b.property_id,p.title,b.user_id,COALESCE(b.guest_name,u.name) AS name,COALESCE(b.guest_email,u.email) AS email,COALESCE(b.guest_phone,u.phone) AS phone,
    b.check_in,b.check_out,b.guests,b.total_minor,b.currency,b.status,b.payment_status,b.source,b.note,b.created_at FROM bookings b JOIN properties p ON p.id=b.property_id LEFT JOIN users u ON u.id=b.user_id`;

  switch (key) {
    // ================= ОГЛЯД =================
    case 'GET dashboard': {
      const days = Math.min(Math.max(Number(q.get('days')) || 30, 1), 365), since = new Date(Date.now() - days * 864e5).toISOString(), today = kyivToday();
      const one = async (sql: string, ...x: unknown[]) => (await db.prepare(sql).bind(...x).first<{ n: number }>())?.n ?? 0;
      const per = (await db.prepare('SELECT substr(created_at,1,10) AS d,COUNT(*) AS n FROM bookings WHERE created_at>=? GROUP BY d ORDER BY d').bind(since).all()).results;
      const recent = (await db.prepare(`${bkSelect} ORDER BY b.created_at DESC LIMIT 8`).all()).results;
      return json({ days, kpi: {
        users: await one('SELECT COUNT(*) n FROM users WHERE deleted_at IS NULL'),
        new_users: await one('SELECT COUNT(*) n FROM users WHERE created_at>=? AND deleted_at IS NULL', since),
        bookings: await one('SELECT COUNT(*) n FROM bookings WHERE created_at>=?', since),
        cancelled: await one("SELECT COUNT(*) n FROM bookings WHERE created_at>=? AND status='cancelled'", since),
        revenue_minor: await one("SELECT COALESCE(SUM(total_minor),0) n FROM bookings WHERE created_at>=? AND status IN ('confirmed','completed')", since),
        reviews: await one('SELECT COUNT(*) n FROM reviews WHERE created_at>=?', since),
        properties: await one('SELECT COUNT(*) n FROM properties WHERE deleted_at IS NULL AND is_published=1'),
        checkins_7d: await one("SELECT COUNT(*) n FROM bookings WHERE status IN ('pending','confirmed') AND check_in>=? AND check_in<=?", today, new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10)),
      }, per_day: per, recent });
    }
    // ================= ВОРОНКА =================
    case 'GET funnel': {
      const days = Math.min(Math.max(Number(q.get('days')) || 30, 1), 365), since = new Date(Date.now() - days * 864e5).toISOString();
      const steps: Record<string, number> = {};
      for (const r of (await db.prepare('SELECT type,COUNT(DISTINCT sid) AS n FROM events WHERE created_at>=? GROUP BY type').bind(since).all<{ type: string; n: number }>()).results) steps[r.type] = r.n;
      const dur = await db.prepare("SELECT AVG(s) AS avg,COUNT(*) AS c FROM (SELECT SUM(CAST(json_extract(meta,'$.ms') AS INTEGER)) AS s FROM events WHERE type='dur' AND created_at>=? GROUP BY sid)").bind(since).first<{ avg: number | null; c: number }>();
      const grp = async (expr: string, type: string, extra = '') => (await db.prepare(`SELECT ${expr} AS k,COUNT(*) AS n FROM events WHERE type=? AND created_at>=? ${extra} GROUP BY k ORDER BY n DESC LIMIT 10`).bind(type, since).all()).results;
      return json({ days, steps, avg_session_ms: Math.round(dur?.avg ?? 0), sessions_timed: dur?.c ?? 0,
        bookings_db: (await db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE created_at>=? AND status<>'cancelled'").bind(since).first<{ n: number }>())?.n ?? 0,
        top_queries: await grp("json_extract(meta,'$.q')", 'search', "AND json_extract(meta,'$.q')<>''"),
        top_regions: await grp("json_extract(meta,'$.region')", 'search', "AND json_extract(meta,'$.region')<>''"),
        searches: (await db.prepare("SELECT COUNT(*) AS total,SUM(json_extract(meta,'$.dates')=1) AS with_dates,SUM(json_extract(meta,'$.n')=0) AS empty FROM events WHERE type='search' AND created_at>=?").bind(since).first()) ?? {},
        top_pages: await grp('path', 'pv'),
        top_properties: (await db.prepare("SELECT property_slug AS k,COUNT(DISTINCT sid) AS n FROM events WHERE type='view_property' AND created_at>=? AND property_slug IS NOT NULL GROUP BY k ORDER BY n DESC LIMIT 10").bind(since).all()).results });
    }
    // ================= КОРИСТУВАЧІ =================
    case 'GET users': {
      const { limit, offset } = page(q), s = (q.get('q') ?? '').trim(), w = ['u.deleted_at IS NULL'], v: unknown[] = [];
      { const f = likeSql(['u.name', 'u.email', 'u.phone'], s); if (f) { w.push(f.sql); v.push(...f.vals); } }
      const total = (await db.prepare(`SELECT COUNT(*) AS n FROM users u WHERE ${w.join(' AND ')}`).bind(...v).first<{ n: number }>())?.n ?? 0;
      const { results } = await db.prepare(`SELECT u.id,u.name,u.email,u.phone,u.role,u.created_at,u.last_login_at,(SELECT COUNT(*) FROM bookings b WHERE b.user_id=u.id) AS bookings
        FROM users u WHERE ${w.join(' AND ')} ORDER BY u.created_at DESC LIMIT ? OFFSET ?`).bind(...v, limit, offset).all();
      return json({ users: results, total });
    }
    case 'GET guests': { // гості без акаунта: контакти з бронювань
      const { results } = await db.prepare(`SELECT guest_email AS email,MAX(guest_name) AS name,MAX(guest_phone) AS phone,COUNT(*) AS bookings,MAX(created_at) AS last_booking
        FROM bookings WHERE user_id IS NULL AND guest_email IS NOT NULL GROUP BY guest_email ORDER BY last_booking DESC LIMIT 200`).all();
      return json({ guests: results });
    }
    case 'GET users/:id': {
      const user = await db.prepare('SELECT id,name,email,phone,role,locale,notify_email,marketing_opt_in,created_at,last_login_at FROM users WHERE id=? AND deleted_at IS NULL').bind(id).first();
      if (!user) return fail('not_found', 404);
      return json({ user, bookings: (await db.prepare(`${bkSelect} WHERE b.user_id=? ORDER BY b.check_in DESC`).bind(id).all()).results,
        reviews: (await db.prepare('SELECT r.id,p.title,r.rating,r.body,r.created_at FROM reviews r JOIN properties p ON p.id=r.property_id WHERE r.user_id=? ORDER BY r.created_at DESC').bind(id).all()).results,
        sessions: (await db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id=? AND expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')").bind(id).first<{ n: number }>())?.n ?? 0 });
    }
    case 'PATCH users/:id': {
      const r = collect(b, { name: txt(1, 80), phone: (v) => (v == null || v === '' ? null : typeof v === 'string' && PHONE.test(v.trim()) ? v.trim() : BAD), role: oneOf('guest', 'host'),
        email: (v) => (typeof v === 'string' && EMAIL.test(v.trim()) && v.trim().length <= 254 ? v.trim().toLowerCase() : BAD) });
      if (typeof r === 'string') return fail(r);
      if (!r.sets.length) return fail('nothing_to_update');
      try { await db.prepare(`UPDATE users SET ${r.sets.join(',')},updated_at=${NOW} WHERE id=? AND deleted_at IS NULL`).bind(...r.vals, id).run(); } catch (e) { if (String(e).includes('UNIQUE')) return fail('email_taken', 409); throw e; }
      await audit(env, 'user.update', 'user', id, Object.keys(b));
      return json({ ok: true });
    }
    case 'POST users/:id/revoke': await db.prepare('DELETE FROM sessions WHERE user_id=?').bind(id).run(); await audit(env, 'user.revoke_sessions', 'user', id); return json({ ok: true });
    case 'DELETE users/:id': {
      await db.batch([db.prepare(`UPDATE users SET deleted_at=${NOW},name='Видалений користувач',email='deleted-'||id||'@invalid',phone=NULL,password_hash=NULL WHERE id=?`).bind(id),
        db.prepare('DELETE FROM sessions WHERE user_id=?').bind(id), db.prepare('DELETE FROM favorites WHERE user_id=?').bind(id), db.prepare('DELETE FROM auth_identities WHERE user_id=?').bind(id)]);
      await audit(env, 'user.delete', 'user', id); return json({ ok: true });
    }
    // ================= БРОНЮВАННЯ =================
    case 'GET bookings': {
      const { limit, offset } = page(q), { wh, v } = bkFilter();
      const total = (await db.prepare(`SELECT COUNT(*) AS n FROM bookings b LEFT JOIN users u ON u.id=b.user_id ${wh}`).bind(...v).first<{ n: number }>())?.n ?? 0;
      return json({ bookings: (await db.prepare(`${bkSelect} ${wh} ORDER BY b.created_at DESC LIMIT ? OFFSET ?`).bind(...v, limit, offset).all()).results, total });
    }
    case 'PATCH bookings/:id': {
      const cur = await db.prepare('SELECT property_id,check_in,check_out,status,total_minor FROM bookings WHERE id=?').bind(id).first<{ property_id: number; check_in: string; check_out: string; status: string; total_minor: number }>();
      if (!cur) return fail('not_found', 404);
      const r = collect(b, { check_in: (v) => (typeof v === 'string' && isDate(v) ? v : BAD), check_out: (v) => (typeof v === 'string' && isDate(v) ? v : BAD), guests: int(1, 100),
        status: oneOf('pending', 'confirmed', 'cancelled', 'completed'), payment_status: oneOf('unpaid', 'pending', 'paid', 'refunded'), property_id: int(1, 1e9),
        guest_name: txt(0, 80, true), guest_email: (v) => (v == null || v === '' ? null : typeof v === 'string' && EMAIL.test(v.trim()) ? v.trim().toLowerCase() : BAD),
        guest_phone: (v) => (v == null || v === '' ? null : typeof v === 'string' && PHONE.test(v.trim()) ? v.trim() : BAD), note: txt(0, 500, true) });
      if (typeof r === 'string') return fail(r === 'invalid_price' ? 'invalid_total' : r);
      const ci = (b.check_in as string) ?? cur.check_in, co = (b.check_out as string) ?? cur.check_out;
      if (co <= ci) return fail('invalid_dates');
      const sets = [...r.sets], vals = [...r.vals];
      if ('total' in b) { const t = num(0, 1e8)(b.total); if (t === BAD) return fail('invalid_total'); sets.push('total_minor=?'); vals.push(Math.round((t as number) * 100)); }
      else if ('check_in' in b || 'check_out' in b || 'property_id' in b) {
        const p = await db.prepare('SELECT id,price_minor,discount_week_pct,discount_month_pct FROM properties WHERE id=?').bind(Number(b.property_id ?? cur.property_id)).first<{ id: number; price_minor: number; discount_week_pct: number; discount_month_pct: number }>();
        if (!p) return fail('not_found', 404); sets.push('total_minor=?'); vals.push((await quote(env, p, ci, co)).total_minor); // з урахуванням сезонних цін і знижки
      }
      if ('status' in b) { sets.push(b.status === 'cancelled' ? `cancelled_at=${NOW}` : 'cancelled_at=NULL'); }
      if (!sets.length) return fail('nothing_to_update');
      try { await db.prepare(`UPDATE bookings SET ${sets.join(',')},updated_at=${NOW} WHERE id=?`).bind(...vals, id).run(); } catch (e) { if (String(e).includes('dates_unavailable')) return fail('dates_unavailable', 409); throw e; }
      await audit(env, 'booking.update', 'booking', id, b); return json({ ok: true });
    }
    case 'POST bookings': { // ручне бронювання (наприклад, за телефоном)
      const p = await db.prepare('SELECT id,price_minor,currency,discount_week_pct,discount_month_pct FROM properties WHERE id=? AND deleted_at IS NULL').bind(Number(b.property_id)).first<{ id: number; price_minor: number; currency: string; discount_week_pct: number; discount_month_pct: number }>();
      if (!p) return fail('not_found', 404);
      const ci = String(b.check_in ?? ''), co = String(b.check_out ?? '');
      if (!isDate(ci) || !isDate(co) || co <= ci) return fail('invalid_dates');
      const name = txt(1, 80)(b.guest_name), email = String(b.guest_email ?? '').trim().toLowerCase(), phone = String(b.guest_phone ?? '').trim(), guests = int(1, 100)(b.guests ?? 1);
      if (name === BAD) return fail('invalid_guest_name'); if (!EMAIL.test(email)) return fail('invalid_guest_email'); if (phone && !PHONE.test(phone)) return fail('invalid_guest_phone'); if (guests === BAD) return fail('invalid_guests');
      const u = await db.prepare('SELECT id FROM users WHERE email=? AND deleted_at IS NULL').bind(email).first<{ id: string }>();
      const nid = crypto.randomUUID();
      try { await db.prepare(`INSERT INTO bookings (id,property_id,user_id,check_in,check_out,guests,total_minor,currency,source,guest_name,guest_email,guest_phone,note) VALUES (?,?,?,?,?,?,?,?,'admin',?,?,?,?)`)
        .bind(nid, p.id, u?.id ?? null, ci, co, guests, (await quote(env, p, ci, co)).total_minor, p.currency, name, email, phone || null, txt(0, 500, true)(b.note) === BAD ? null : txt(0, 500, true)(b.note)).run(); }
      catch (e) { if (String(e).includes('dates_unavailable')) return fail('dates_unavailable', 409); throw e; }
      await audit(env, 'booking.create', 'booking', nid); return json({ ok: true, id: nid }, 201);
    }
    case 'DELETE bookings/:id': await db.prepare('DELETE FROM bookings WHERE id=?').bind(id).run(); await audit(env, 'booking.delete', 'booking', id); return json({ ok: true });
    // ================= ОСЕЛІ =================
    case 'GET meta': return json({ regions: (await db.prepare('SELECT r.id,r.slug,r.name,r.description,(SELECT COUNT(*) FROM properties p WHERE p.region_id=r.id AND p.deleted_at IS NULL) AS properties FROM regions r ORDER BY r.sort_order,r.name').all()).results,
      amenities: (await db.prepare('SELECT id,code,name_uk FROM amenities ORDER BY id').all()).results, types: (await db.prepare('SELECT DISTINCT type FROM properties WHERE deleted_at IS NULL ORDER BY type').all()).results.map((x) => (x as { type: string }).type) });
    case 'GET properties': {
      const { limit, offset } = page(q, 50), s = (q.get('q') ?? '').trim(), w = ['p.deleted_at IS NULL'], v: unknown[] = [];
      { const f = likeSql(['p.title', 'r.name', 'p.slug'], s); if (f) { w.push(f.sql); v.push(...f.vals); } }
      const { results } = await db.prepare(`SELECT p.id,p.slug,p.title,p.type,p.price_minor,p.max_guests,p.is_published,p.featured,p.featured_order,p.rating_avg,p.rating_count,r.name AS region,
        (SELECT ${thumbUrl} FROM property_photos WHERE property_id=p.id ORDER BY is_cover DESC,sort_order LIMIT 1) AS cover,(SELECT COUNT(*) FROM property_photos WHERE property_id=p.id) AS photos
        FROM properties p JOIN regions r ON r.id=p.region_id WHERE ${w.join(' AND ')} ORDER BY p.id DESC LIMIT ? OFFSET ?`).bind(...v, limit, offset).all();
      return json({ properties: results });
    }
    case 'GET properties/:id': {
      const p = await db.prepare('SELECT * FROM properties WHERE id=? AND deleted_at IS NULL').bind(n).first();
      if (!p) return fail('not_found', 404);
      return json({ property: p, photos: (await db.prepare(`SELECT id,${photoUrl} AS url,${thumbUrl} AS thumb,r2_key,alt,sort_order,is_cover FROM property_photos WHERE property_id=? ORDER BY is_cover DESC,sort_order,id`).bind(n).all()).results,
        amenity_ids: (await db.prepare('SELECT amenity_id FROM property_amenities WHERE property_id=?').bind(n).all()).results.map((x) => (x as { amenity_id: number }).amenity_id), r2: !!env.IMAGES });
    }
    case 'POST properties': {
      const r = collect({ is_published: 0, featured: 0, featured_order: 0, check_in_time: '14:00', check_out_time: '11:00', min_nights: 1, max_guests: 2, ...b }, PROP);
      if (typeof r === 'string') return fail(r);
      if (!r.sets.some((x) => x.startsWith('title=')) || !r.sets.some((x) => x.startsWith('slug=')) || !r.sets.some((x) => x.startsWith('region_id=')) || !r.sets.some((x) => x.startsWith('type=')) || !r.sets.some((x) => x.startsWith('price_minor='))) return fail('missing_fields');
      const cols = r.sets.map((x) => x.slice(0, -2));
      if (!(await db.prepare('SELECT 1 AS x FROM regions WHERE id=?').bind(b.region_id).first())) return fail('invalid_region_id');
      try { const res = await db.prepare(`INSERT INTO properties (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).bind(...r.vals).run(); await audit(env, 'property.create', 'property', res.meta.last_row_id, { title: b.title }); return json({ ok: true, id: res.meta.last_row_id }, 201); }
      catch (e) { if (String(e).includes('UNIQUE')) return fail('slug_taken', 409); throw e; }
    }
    case 'PATCH properties/:id': {
      const r = collect(b, PROP); if (typeof r === 'string') return fail(r);
      if (!r.sets.length) return fail('nothing_to_update');
      if ('region_id' in b && !(await db.prepare('SELECT 1 AS x FROM regions WHERE id=?').bind(b.region_id).first())) return fail('invalid_region_id');
      try { await db.prepare(`UPDATE properties SET ${r.sets.join(',')},updated_at=${NOW} WHERE id=? AND deleted_at IS NULL`).bind(...r.vals, n).run(); } catch (e) { if (String(e).includes('UNIQUE')) return fail('slug_taken', 409); throw e; }
      await audit(env, 'property.update', 'property', n, Object.keys(b)); return json({ ok: true });
    }
    case 'DELETE properties/:id': { // м'яке видалення; активні майбутні бронювання блокують видалення
      if (await db.prepare("SELECT 1 AS x FROM bookings WHERE property_id=? AND status IN ('pending','confirmed') AND check_out>=?").bind(n, kyivToday()).first()) return fail('has_active_bookings', 409);
      await db.prepare(`UPDATE properties SET deleted_at=${NOW},is_published=0,featured=0 WHERE id=?`).bind(n).run(); await audit(env, 'property.delete', 'property', n); return json({ ok: true });
    }
    case 'PUT properties/:id/amenities': {
      const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(Number).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 100) : null;
      if (!ids) return fail('invalid_ids');
      await db.batch([db.prepare('DELETE FROM property_amenities WHERE property_id=?').bind(n), ...ids.map((x) => db.prepare('INSERT OR IGNORE INTO property_amenities (property_id,amenity_id) SELECT ?,id FROM amenities WHERE id=?').bind(n, x))]);
      await audit(env, 'property.amenities', 'property', n, ids); return json({ ok: true });
    }
    // ----- календар: закриті дати та зв'язок з Booking.com -----
    case 'GET properties/:id/calendar': {
      const p = await db.prepare('SELECT slug FROM properties WHERE id=? AND deleted_at IS NULL').bind(n).first<{ slug: string }>();
      if (!p) return fail('not_found', 404);
      const l = await db.prepare("SELECT ical_import_url,ical_export_token,enabled,last_synced_at,last_status FROM channel_links WHERE property_id=? AND channel='booking_com'").bind(n)
        .first<{ ical_import_url: string | null; ical_export_token: string | null; enabled: number; last_synced_at: string | null; last_status: string | null }>();
      return json({ blocks: (await db.prepare('SELECT id,start_date,end_date,reason,source FROM availability_blocks WHERE property_id=? AND end_date>=? ORDER BY start_date,id LIMIT 300').bind(n, kyivToday()).all()).results,
        channel: l ? { import_url: l.ical_import_url, enabled: !!l.enabled, last_synced_at: l.last_synced_at, last_status: l.last_status,
          export_url: l.ical_export_token ? `${new URL(request.url).origin}/api/ical/${p.slug}.ics?t=${l.ical_export_token}` : null } : null });
    }
    case 'POST properties/:id/blocks': { // закрити дати вручну (господар зайнятий, ремонт); вони ж потрапляють у календар для Booking
      const from = String(b.start_date ?? ''), to = String(b.end_date ?? ''), reason = oneOf('host', 'maintenance')(b.reason ?? 'host');
      if (!isDate(from) || !isDate(to) || to <= from || nights(from, to) > 730) return fail('invalid_dates');
      if (reason === BAD) return fail('invalid_reason');
      if (!(await db.prepare('SELECT 1 AS x FROM properties WHERE id=? AND deleted_at IS NULL').bind(n).first())) return fail('not_found', 404);
      if (await db.prepare("SELECT 1 AS x FROM bookings WHERE property_id=? AND status IN ('pending','confirmed') AND check_in<? AND check_out>?").bind(n, to, from).first()) return fail('has_bookings', 409);
      const res = await db.prepare("INSERT INTO availability_blocks (property_id,start_date,end_date,reason,source) VALUES (?,?,?,?,'manual')").bind(n, from, to, reason).run();
      await audit(env, 'block.create', 'property', n, { from, to, reason }); return json({ ok: true, id: res.meta.last_row_id }, 201);
    }
    case 'DELETE blocks/:id': { // видаляються лише ручні; дати з Booking керуються синхронізацією
      const k = await db.prepare('SELECT property_id,source FROM availability_blocks WHERE id=?').bind(n).first<{ property_id: number; source: string }>();
      if (!k) return fail('not_found', 404);
      if (k.source !== 'manual') return fail('not_manual', 409);
      await db.prepare('DELETE FROM availability_blocks WHERE id=?').bind(n).run(); await audit(env, 'block.delete', 'property', k.property_id, { id: n }); return json({ ok: true });
    }
    case 'PUT properties/:id/channel': { // посилання на календар Booking.com (імпорт) і вмикач; наше посилання (експорт) створюється автоматично
      if (!(await db.prepare('SELECT 1 AS x FROM properties WHERE id=? AND deleted_at IS NULL').bind(n).first())) return fail('not_found', 404);
      const raw = typeof b.import_url === 'string' ? b.import_url.trim() : '';
      let url: string | null = null;
      if (raw) { try { const u = new URL(raw); if (u.protocol !== 'https:' || raw.length > 1000) return fail('invalid_url'); url = u.href; } catch { return fail('invalid_url'); } }
      const tok = [...crypto.getRandomValues(new Uint8Array(24))].map((x) => x.toString(16).padStart(2, '0')).join('');
      await db.prepare(`INSERT INTO channel_links (property_id,channel,ical_import_url,ical_export_token,enabled) VALUES (?,'booking_com',?,?,?)
        ON CONFLICT(property_id,channel) DO UPDATE SET ical_import_url=excluded.ical_import_url,enabled=excluded.enabled,ical_export_token=COALESCE(channel_links.ical_export_token,excluded.ical_export_token)`).bind(n, url, tok, b.enabled === false ? 0 : 1).run();
      await audit(env, 'channel.save', 'property', n, { import: !!url, enabled: b.enabled !== false }); return json({ ok: true });
    }
    case 'POST properties/:id/channel/token': { // нове наше посилання; старе в Booking перестане працювати
      const tok = [...crypto.getRandomValues(new Uint8Array(24))].map((x) => x.toString(16).padStart(2, '0')).join('');
      const r = await db.prepare("UPDATE channel_links SET ical_export_token=? WHERE property_id=? AND channel='booking_com'").bind(tok, n).run();
      if (r.meta.changes !== 1) return fail('not_found', 404);
      await audit(env, 'channel.token', 'property', n); return json({ ok: true });
    }
    case 'POST properties/:id/channel/sync': {
      const r = await syncProperty(db, n); if (!r) return fail('no_import_url', 409);
      await audit(env, 'channel.sync', 'property', n, { status: r.status }); return json({ ok: !r.status.startsWith('error'), status: r.status });
    }
    // ================= ЕКСПОРТ CSV =================
    case 'GET export/:id': { // :id = bookings | users | guests; до 20 000 рядків
      if (id === 'bookings') { // ті самі фільтри, що й у списку бронювань
      const { wh, v } = bkFilter(), ST: Record<string, string> = { pending: 'Очікує', confirmed: 'Підтверджено', cancelled: 'Скасовано', completed: 'Завершено' }, PS: Record<string, string> = { unpaid: 'Не оплачено', pending: 'Очікує оплати', paid: 'Оплачено', refunded: 'Повернено' };
      const rows = (await db.prepare(`${bkSelect} ${wh} ORDER BY b.created_at DESC LIMIT 20000`).bind(...v).all<{ ref: string; created_at: string; status: string; payment_status: string; title: string; check_in: string; check_out: string; guests: number; total_minor: number; currency: string; name: string | null; email: string | null; phone: string | null; source: string; note: string | null }>()).results;
      await audit(env, 'export', 'bookings', '-', { rows: rows.length });
      return csv('bookings', ['Номер', 'Створено', 'Статус', 'Оплата', 'Оселя', 'Заїзд', 'Виїзд', 'Ночей', 'Гостей', 'Сума', 'Валюта', 'Гість', 'E-mail', 'Телефон', 'Джерело', 'Коментар'],
        rows.map((r) => [r.ref, r.created_at.slice(0, 16).replace('T', ' '), ST[r.status] ?? r.status, PS[r.payment_status] ?? r.payment_status, r.title, r.check_in, r.check_out, nights(r.check_in, r.check_out), r.guests, uah(r.total_minor), r.currency, r.name, r.email, r.phone, r.source, r.note]));
      }
      if (id === 'users') {
      const s = (q.get('q') ?? '').trim(), w = ['u.deleted_at IS NULL'], v: unknown[] = [];
      { const f = likeSql(['u.name', 'u.email', 'u.phone'], s); if (f) { w.push(f.sql); v.push(...f.vals); } }
      const rows = (await db.prepare(`SELECT u.name,u.email,u.phone,u.role,u.created_at,u.last_login_at,(SELECT COUNT(*) FROM bookings b WHERE b.user_id=u.id) AS bookings FROM users u WHERE ${w.join(' AND ')} ORDER BY u.created_at DESC LIMIT 20000`).bind(...v)
        .all<{ name: string; email: string; phone: string | null; role: string; created_at: string; last_login_at: string | null; bookings: number }>()).results;
      await audit(env, 'export', 'users', '-', { rows: rows.length });
      return csv('users', ['Ім\'я', 'E-mail', 'Телефон', 'Роль', 'Бронювань', 'Реєстрація', 'Останній вхід'], rows.map((r) => [r.name, r.email.endsWith('.invalid') ? '' : r.email, r.phone, r.role, r.bookings, r.created_at.slice(0, 10), r.last_login_at ? r.last_login_at.slice(0, 16).replace('T', ' ') : '']));
      }
      if (id === 'guests') {
      const rows = (await db.prepare(`SELECT guest_email AS email,MAX(guest_name) AS name,MAX(guest_phone) AS phone,COUNT(*) AS bookings,MAX(created_at) AS last_booking
        FROM bookings WHERE user_id IS NULL AND guest_email IS NOT NULL GROUP BY guest_email ORDER BY last_booking DESC LIMIT 20000`).all<{ email: string; name: string | null; phone: string | null; bookings: number; last_booking: string }>()).results;
      await audit(env, 'export', 'guests', '-', { rows: rows.length });
      return csv('guests', ['Ім\'я', 'E-mail', 'Телефон', 'Бронювань', 'Останнє бронювання'], rows.map((r) => [r.name, r.email, r.phone, r.bookings, r.last_booking.slice(0, 10)]));
      }
      return fail('not_found', 404);
    }
    // ----- сезонні ціни -----
    case 'GET properties/:id/prices': return json({ rules: (await db.prepare('SELECT id,name,start_date,end_date,price_minor FROM price_rules WHERE property_id=? AND end_date>=? ORDER BY start_date,id LIMIT 200').bind(n, kyivToday()).all()).results });
    case 'POST properties/:id/prices': { // ціна за ніч на період: ночі від start_date до end_date включно
      const name = txt(1, 60)(b.name), from = String(b.start_date ?? ''), to = String(b.end_date ?? ''), price = num(0, 1e7)(b.price);
      if (name === BAD) return fail('invalid_name'); if (price === BAD) return fail('invalid_price');
      if (!isDate(from) || !isDate(to) || to < from || nights(from, to) > 730) return fail('invalid_dates');
      if (!(await db.prepare('SELECT 1 AS x FROM properties WHERE id=? AND deleted_at IS NULL').bind(n).first())) return fail('not_found', 404);
      const res = await db.prepare('INSERT INTO price_rules (property_id,name,start_date,end_date,price_minor) VALUES (?,?,?,?,?)').bind(n, name, from, to, Math.round((price as number) * 100)).run();
      await audit(env, 'price.create', 'property', n, { from, to, price }); return json({ ok: true, id: res.meta.last_row_id }, 201);
    }
    case 'DELETE prices/:id': {
      const k = await db.prepare('SELECT property_id FROM price_rules WHERE id=?').bind(n).first<{ property_id: number }>(); if (!k) return fail('not_found', 404);
      await db.prepare('DELETE FROM price_rules WHERE id=?').bind(n).run(); await audit(env, 'price.delete', 'property', k.property_id, { id: n }); return json({ ok: true });
    }
    // ================= АДМІНІСТРАТОРИ (лише власник) =================
    case 'GET admins': return json({ env_owner: adminConfigured(env), admins: (await db.prepare('SELECT id,email,name,role,totp_secret IS NOT NULL AS totp,disabled,created_at,last_login_at FROM admins ORDER BY id').all()).results });
    case 'POST admins': { // пароль генерує сервер і показує один раз; 2FA за замовчуванням увімкнено
      const email = String(b.email ?? '').trim().toLowerCase(), name = txt(1, 80)(b.name), role = oneOf('owner', 'manager')(b.role ?? 'manager');
      if (!EMAIL.test(email) || email.length > 254) return fail('invalid_email'); if (name === BAD) return fail('invalid_name'); if (role === BAD) return fail('invalid_role');
      const password = randomPassword(), secret = b.totp === false ? null : newTotpSecret();
      try { const r = await db.prepare('INSERT INTO admins (email,name,password_hash,role,totp_secret) VALUES (?,?,?,?,?)').bind(email, name, await hashPassword(password), role, secret).run();
        await audit(env, 'staff.create', 'admin', r.meta.last_row_id, { email, role, totp: !!secret });
        return json({ ok: true, id: r.meta.last_row_id, password, totp_secret: secret, totp_uri: secret ? `otpauth://totp/BookingApp:${encodeURIComponent(email)}?secret=${secret}&issuer=BookingApp` : null }, 201);
      } catch (e) { if (String(e).includes('UNIQUE')) return fail('email_taken', 409); throw e; }
    }
    case 'PATCH admins/:id': {
      if (n === who.id) return fail('cannot_modify_self', 409); // себе не вимкнути й не понизити, щоб не втратити доступ
      const cur = await db.prepare('SELECT email FROM admins WHERE id=?').bind(n).first<{ email: string }>(); if (!cur) return fail('not_found', 404);
      const sets: string[] = [], vals: unknown[] = [], out: Record<string, unknown> = { ok: true }; let kill = false;
      if ('name' in b) { const v = txt(1, 80)(b.name); if (v === BAD) return fail('invalid_name'); sets.push('name=?'); vals.push(v); }
      if ('role' in b) { const v = oneOf('owner', 'manager')(b.role); if (v === BAD) return fail('invalid_role'); sets.push('role=?'); vals.push(v); }
      if ('disabled' in b) { sets.push('disabled=?'); vals.push(b.disabled ? 1 : 0); if (b.disabled) kill = true; }
      if (b.reset_password) { const pw = randomPassword(); sets.push('password_hash=?'); vals.push(await hashPassword(pw)); out.password = pw; kill = true; }
      if (b.totp === 'new') { const s = newTotpSecret(); sets.push('totp_secret=?'); vals.push(s); out.totp_secret = s; out.totp_uri = `otpauth://totp/BookingApp:${encodeURIComponent(cur.email)}?secret=${s}&issuer=BookingApp`; kill = true; }
      else if (b.totp === 'off') { sets.push('totp_secret=NULL'); kill = true; }
      if (!sets.length) return fail('nothing_to_update');
      await db.prepare(`UPDATE admins SET ${sets.join(',')} WHERE id=?`).bind(...vals, n).run();
      if (kill) await db.prepare('DELETE FROM admin_sessions WHERE admin_id=?').bind(n).run(); // вимкнення, новий пароль чи 2FA завершують чинні входи
      await audit(env, 'staff.update', 'admin', n, { fields: Object.keys(b) }); return json(out);
    }
    case 'DELETE admins/:id': {
      if (n === who.id) return fail('cannot_modify_self', 409);
      await db.prepare('DELETE FROM admin_sessions WHERE admin_id=?').bind(n).run();
      const r = await db.prepare('DELETE FROM admins WHERE id=?').bind(n).run(); if (r.meta.changes !== 1) return fail('not_found', 404);
      await audit(env, 'staff.delete', 'admin', n); return json({ ok: true });
    }
    case 'POST me/:id': { // свій пароль (лише для адмінів із бази; пароль власника лежить у змінних Cloudflare)
      if (id !== 'password') return fail('not_found', 404);
      if (who.id == null) return fail('owner_env', 409);
      const cur = String(b.current ?? ''), next = String(b.password ?? '');
      if (next.length < 12 || next.length > 200) return fail('invalid_password');
      const row = await db.prepare('SELECT password_hash FROM admins WHERE id=?').bind(who.id).first<{ password_hash: string }>();
      if (!row || !(await verifyPassword(cur, row.password_hash))) return fail('wrong_password', 403);
      const me = await currentAdminHash(env, request);
      await db.batch([db.prepare('UPDATE admins SET password_hash=? WHERE id=?').bind(await hashPassword(next), who.id), db.prepare('DELETE FROM admin_sessions WHERE admin_id=? AND token_hash<>?').bind(who.id, me)]);
      await audit(env, 'staff.password', 'admin', who.id); return json({ ok: true });
    }
    case 'GET live': { // «відбитки» списків для живого оновлення адмінки (нові бронювання, відгуки, зміни від інших адмінів)
      const [bk, rv] = await db.batch([
        db.prepare("SELECT COUNT(*) AS n,COALESCE(MAX(updated_at),'') AS u FROM bookings"),
        db.prepare("SELECT COUNT(*) AS n,COALESCE(MAX(id),0) AS m,COALESCE(SUM(is_published),0) AS p,COALESCE(SUM(pending),0) AS q,COALESCE(SUM(rating),0) AS r,COALESCE(SUM(length(COALESCE(body,''))),0) AS l FROM reviews"),
      ]);
      const v = (r: D1Result<unknown>) => Object.values((r.results[0] ?? {}) as Record<string, unknown>).join('.');
      return json({ ok: true, bookings: v(bk), reviews: v(rv) });
    }
    case 'PUT featured': { // рекомендації на головній: порядок = порядок у масиві
      const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(Number).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 48) : null;
      if (!ids) return fail('invalid_ids');
      await db.batch([db.prepare('UPDATE properties SET featured=0'), ...ids.map((x, i) => db.prepare('UPDATE properties SET featured=1,featured_order=? WHERE id=? AND deleted_at IS NULL').bind(i + 1, x))]);
      await audit(env, 'featured.set', 'property', '-', ids); return json({ ok: true });
    }
    // ----- фото (R2) -----
    case 'POST properties/:id/photos': {
      if (!env.IMAGES) return fail('r2_not_configured', 503);
      if (!(await db.prepare('SELECT 1 AS x FROM properties WHERE id=? AND deleted_at IS NULL').bind(n).first())) return fail('not_found', 404);
      if (Number(request.headers.get('content-length') ?? 0) > 12 * 1024 * 1024) return fail('file_too_large', 413);
      const buf = await request.arrayBuffer();
      if (buf.byteLength > 12 * 1024 * 1024 || buf.byteLength < 100) return fail('file_too_large', 413);
      const type = sniff(new Uint8Array(buf, 0, 16));
      if (!type) return fail('unsupported_type', 415);
      const k = `properties/${n}/${crypto.randomUUID()}.${IMG[type]}`;
      await env.IMAGES.put(k, buf, { httpMetadata: { contentType: type } });
      const st = await db.prepare('SELECT COALESCE(MAX(sort_order),0)+1 AS next,SUM(is_cover) AS cov FROM property_photos WHERE property_id=?').bind(n).first<{ next: number; cov: number | null }>();
      const alt = decodeURIComponent(request.headers.get('x-alt') ?? '').slice(0, 200) || null;
      const res = await db.prepare('INSERT INTO property_photos (property_id,r2_key,alt,sort_order,is_cover) VALUES (?,?,?,?,?)').bind(n, k, alt, st?.next ?? 1, st?.cov ? 0 : 1).run();
      await audit(env, 'photo.upload', 'property', n, { key: k }); return json({ ok: true, id: res.meta.last_row_id, url: '/img/' + k }, 201);
    }
    case 'POST properties/:id/photos/thumb': { // мініатюра для вже завантаженого фото (x-photo = id фото); адмінка стискає й готує її в браузері
      if (!env.IMAGES) return fail('r2_not_configured', 503);
      const ph = await db.prepare('SELECT r2_key,thumb_key FROM property_photos WHERE id=? AND property_id=?').bind(Number(request.headers.get('x-photo')), n).first<{ r2_key: string | null; thumb_key: string | null }>();
      if (!ph || !ph.r2_key) return fail('not_found', 404);
      const buf = await request.arrayBuffer();
      if (buf.byteLength > 1024 * 1024 || buf.byteLength < 100) return fail('file_too_large', 413);
      const type = sniff(new Uint8Array(buf, 0, 16)); if (!type) return fail('unsupported_type', 415);
      const tk = ph.r2_key.replace(/\.[a-z]+$/, '') + '-t.' + IMG[type];
      await env.IMAGES.put(tk, buf, { httpMetadata: { contentType: type } });
      if (ph.thumb_key && ph.thumb_key !== tk) await env.IMAGES.delete(ph.thumb_key).catch(() => undefined);
      await db.prepare('UPDATE property_photos SET thumb_key=? WHERE id=?').bind(tk, Number(request.headers.get('x-photo'))).run();
      return json({ ok: true, url: '/img/' + tk });
    }
    case 'POST properties/:id/photos/reorder': {
      const ids = Array.isArray(b.ids) ? b.ids.map(Number).filter((x) => Number.isInteger(x)) : null;
      if (!ids) return fail('invalid_ids');
      await db.batch(ids.map((x, i) => db.prepare('UPDATE property_photos SET sort_order=? WHERE id=? AND property_id=?').bind(i + 1, x, n))); return json({ ok: true });
    }
    case 'PATCH photos/:id': {
      const ph = await db.prepare('SELECT property_id FROM property_photos WHERE id=?').bind(n).first<{ property_id: number }>();
      if (!ph) return fail('not_found', 404);
      const st = [];
      if ('alt' in b) { const v = txt(0, 200, true)(b.alt); if (v === BAD) return fail('invalid_alt'); st.push(db.prepare('UPDATE property_photos SET alt=? WHERE id=?').bind(v, n)); }
      if (b.is_cover) st.push(db.prepare('UPDATE property_photos SET is_cover=0 WHERE property_id=?').bind(ph.property_id), db.prepare('UPDATE property_photos SET is_cover=1 WHERE id=?').bind(n));
      if (!st.length) return fail('nothing_to_update');
      await db.batch(st); return json({ ok: true });
    }
    case 'DELETE photos/:id': {
      const ph = await db.prepare('SELECT property_id,r2_key,thumb_key,is_cover FROM property_photos WHERE id=?').bind(n).first<{ property_id: number; r2_key: string | null; thumb_key: string | null; is_cover: number }>();
      if (!ph) return fail('not_found', 404);
      if (ph.r2_key && env.IMAGES) await env.IMAGES.delete(ph.r2_key).catch(() => undefined);
      if (ph.thumb_key && env.IMAGES) await env.IMAGES.delete(ph.thumb_key).catch(() => undefined);
      await db.prepare('DELETE FROM property_photos WHERE id=?').bind(n).run();
      if (ph.is_cover) await db.prepare('UPDATE property_photos SET is_cover=1 WHERE id=(SELECT id FROM property_photos WHERE property_id=? ORDER BY sort_order,id LIMIT 1)').bind(ph.property_id).run();
      await audit(env, 'photo.delete', 'property', ph.property_id); return json({ ok: true });
    }
    // ----- регіони та зручності -----
    case 'POST regions': { const r = collect(b, { name: txt(1, 80), slug: PROP.slug, description: txt(0, 500, true) }); if (typeof r === 'string' || r.sets.length < 2) return fail('invalid_region');
      try { const cols = r.sets.map((x) => x.slice(0, -2)); const res = await db.prepare(`INSERT INTO regions (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).bind(...r.vals).run(); return json({ ok: true, id: res.meta.last_row_id }, 201); } catch (e) { if (String(e).includes('UNIQUE')) return fail('slug_taken', 409); throw e; } }
    case 'PATCH regions/:id': { const r = collect(b, { name: txt(1, 80), slug: PROP.slug, description: txt(0, 500, true) }); if (typeof r === 'string') return fail(r); if (!r.sets.length) return fail('nothing_to_update');
      try { await db.prepare(`UPDATE regions SET ${r.sets.join(',')} WHERE id=?`).bind(...r.vals, n).run(); return json({ ok: true }); } catch (e) { if (String(e).includes('UNIQUE')) return fail('slug_taken', 409); throw e; } }
    case 'DELETE regions/:id': { if (await db.prepare('SELECT 1 AS x FROM properties WHERE region_id=?').bind(n).first()) return fail('region_in_use', 409); await db.prepare('DELETE FROM regions WHERE id=?').bind(n).run(); return json({ ok: true }); }
    case 'POST amenities': { const nm = txt(1, 60)(b.name_uk), code = rx(/^[a-z0-9_]{2,30}$/)(b.code); if (nm === BAD || code === BAD) return fail('invalid_amenity');
      try { await db.prepare('INSERT INTO amenities (code,name_uk) VALUES (?,?)').bind(code, nm).run(); return json({ ok: true }, 201); } catch (e) { if (String(e).includes('UNIQUE')) return fail('code_taken', 409); throw e; } }
    case 'DELETE amenities/:id': await db.prepare('DELETE FROM amenities WHERE id=?').bind(n).run(); return json({ ok: true });
    // ================= ВІДГУКИ =================
    case 'GET reviews': {
      const { limit, offset } = page(q), w: string[] = [], v: unknown[] = [];
      if (q.get('property')) { w.push('r.property_id=?'); v.push(Number(q.get('property'))); }
      if (q.get('rating')) { w.push('r.rating=?'); v.push(Number(q.get('rating'))); }
      const st = q.get('status'); if (st === 'pending') w.push('r.pending=1'); else if (st === 'hidden') w.push('r.is_published=0 AND r.pending=0'); else if (st === 'published') w.push('r.is_published=1');
      const wh = w.length ? 'WHERE ' + w.join(' AND ') : '';
      const pending = (await db.prepare('SELECT COUNT(*) AS n FROM reviews WHERE pending=1').first<{ n: number }>())?.n ?? 0;
      return json({ pending, reviews: (await db.prepare(`SELECT r.id,r.property_id,p.title,COALESCE(r.author_name,u.name,'Гість') AS author,r.user_id,r.rating,r.body,r.verified,r.is_published,r.pending,r.created_at
        FROM reviews r JOIN properties p ON p.id=r.property_id LEFT JOIN users u ON u.id=r.user_id ${wh} ORDER BY r.pending DESC,r.created_at DESC,r.id DESC LIMIT ? OFFSET ?`).bind(...v, limit, offset).all()).results });
    }
    case 'POST reviews': {
      const pid = Number(b.property_id), rt = int(1, 5)(b.rating), nm = txt(2, 60)(b.author_name), bd = txt(0, 1000, true)(b.body);
      if (!(await db.prepare('SELECT 1 AS x FROM properties WHERE id=? AND deleted_at IS NULL').bind(pid).first())) return fail('not_found', 404);
      if (rt === BAD) return fail('invalid_rating'); if (nm === BAD) return fail('invalid_author_name'); if (bd === BAD) return fail('invalid_body');
      const when = typeof b.created_at === 'string' && isDate(b.created_at) ? b.created_at + 'T12:00:00.000Z' : new Date().toISOString();
      const res = await db.prepare('INSERT INTO reviews (property_id,rating,body,author_name,verified,is_published,created_at) VALUES (?,?,?,?,?,?,?)').bind(pid, rt, bd, nm, b.verified ? 1 : 0, b.is_published === false ? 0 : 1, when).run();
      await recalc(pid).run(); await audit(env, 'review.create', 'review', res.meta.last_row_id); return json({ ok: true, id: res.meta.last_row_id }, 201);
    }
    case 'PATCH reviews/:id': {
      const cur = await db.prepare('SELECT property_id FROM reviews WHERE id=?').bind(n).first<{ property_id: number }>(); if (!cur) return fail('not_found', 404);
      const r = collect(b, { author_name: txt(2, 60), rating: int(1, 5), body: txt(0, 1000, true), verified: flag, is_published: flag });
      if (typeof r === 'string') return fail(r); if (!r.sets.length) return fail('nothing_to_update');
      if ('is_published' in b) r.sets.push('pending=0'); // будь-яке рішення (показати чи сховати) знімає відгук із черги модерації
      await db.prepare(`UPDATE reviews SET ${r.sets.join(',')} WHERE id=?`).bind(...r.vals, n).run(); await recalc(cur.property_id).run(); await audit(env, 'review.update', 'review', n, Object.keys(b)); return json({ ok: true });
    }
    case 'DELETE reviews/:id': {
      const cur = await db.prepare('SELECT property_id FROM reviews WHERE id=?').bind(n).first<{ property_id: number }>(); if (!cur) return fail('not_found', 404);
      await db.prepare('DELETE FROM reviews WHERE id=?').bind(n).run(); await recalc(cur.property_id).run(); await audit(env, 'review.delete', 'review', n); return json({ ok: true });
    }
    // ================= БЕЗПЕКА =================
    case 'GET security': {
      const me = await currentAdminHash(env, request), since = new Date(Date.now() - 864e5).toISOString(), hr = Math.floor(Date.now() / 1000) - 3600;
      const sessions = (await db.prepare("SELECT token_hash,created_at,expires_at,user_agent FROM admin_sessions WHERE expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') ORDER BY created_at DESC").all<{ token_hash: string; created_at: string; expires_at: string; user_agent: string | null }>()).results
        .map((s) => ({ id: s.token_hash.slice(0, 12), current: s.token_hash === me, created_at: s.created_at, expires_at: s.expires_at, user_agent: s.user_agent }));
      const cnt = async (sql: string, ...x: unknown[]) => (await db.prepare(sql).bind(...x).first<{ n: number }>())?.n ?? 0;
      return json({ checks: [
        { ok: adminConfigured(env), label: 'Вхід адміна задано хешами у змінних Cloudflare (пароль і пошту неможливо прочитати)' },
        { ok: !!env.ADMIN_TOTP_SECRET, label: 'Двофакторний код (TOTP) під час входу', hint: 'Додайте секрет ADMIN_TOTP_SECRET (див. scripts/hash-admin.mjs --totp)' },
        { ok: (env.SESSION_SECRET ?? '').length >= 32, label: 'SESSION_SECRET довгий (від 32 символів)' },
        { ok: new URL(request.url).protocol === 'https:', label: 'З\'єднання захищене (HTTPS)' },
        { ok: captchaOn(env), label: 'Cloudflare Turnstile на формах', hint: 'Додайте TURNSTILE_SITE_KEY і TURNSTILE_SECRET' },
        { ok: !!env.IMAGES, label: 'R2 підключено для фото', hint: 'Додайте біндинг IMAGES (R2) у wrangler.toml' },
      ], sessions,
      login_log: (await db.prepare('SELECT event,ok,ip_hash,user_agent,created_at FROM admin_log ORDER BY id DESC LIMIT 40').all()).results,
      audit: (await db.prepare("SELECT action,entity,entity_id,meta,created_at FROM audit_log WHERE action LIKE 'admin.%' ORDER BY id DESC LIMIT 40").all()).results,
      stats: { failed_24h: await cnt("SELECT COUNT(*) n FROM admin_log WHERE ok=0 AND created_at>=?", since), ok_24h: await cnt('SELECT COUNT(*) n FROM admin_log WHERE ok=1 AND created_at>=?', since),
        limits_1h: (await db.prepare("SELECT substr(key,1,instr(key,':')-1) AS action,SUM(count) AS n FROM rate_limits WHERE window_start>? GROUP BY action ORDER BY n DESC").bind(hr).all()).results } });
    }
    case 'DELETE sessions': await db.prepare('DELETE FROM admin_sessions WHERE token_hash<>?').bind(await currentAdminHash(env, request)).run(); await audit(env, 'sessions.revoke_others', 'admin', '-'); return json({ ok: true });
    case 'DELETE sessions/:id': { if (!/^[0-9a-f]{12}$/.test(id)) return fail('invalid_id'); await db.prepare("DELETE FROM admin_sessions WHERE token_hash LIKE ?||'%' AND token_hash<>?").bind(id, await currentAdminHash(env, request)).run(); return json({ ok: true }); }
    default: return fail('not_found', 404);
  }
};
