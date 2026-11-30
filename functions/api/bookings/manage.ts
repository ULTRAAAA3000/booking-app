import { Env, json, fail, ready, sameOrigin, body, str, hmac, kyivToday, nights } from '../../_lib/core';
import { rateLimit } from '../../_lib/guard';
import { notifyOwner, ownerCancelMail } from '../../_lib/mail';

const TOK = /^[0-9a-f]{64}$/;
interface Row { id: string; title: string; slug: string; check_in: string; check_out: string; guests: number; total_minor: number; currency: string; status: string; guest_name: string | null }
const find = (env: Env, h: string) => env.DB.prepare(`SELECT b.id,p.title,p.slug,b.check_in,b.check_out,b.guests,b.total_minor,b.currency,b.status,b.guest_name
  FROM bookings b JOIN properties p ON p.id=b.property_id WHERE b.manage_token_hash=?`).bind(h).first<Row>();

// GET ?t=токен: бронювання за посиланням із листа (гість без акаунта). Персональних даних гостя не віддаємо.
export const onRequestGet: PagesFunction<Env> = async ({ env, request }) => {
  const bad = ready(env); if (bad) return bad;
  const rl = await rateLimit(env, request, 'manage', 30, 600); if (rl) return rl;
  const t = new URL(request.url).searchParams.get('t') ?? '';
  const b = TOK.test(t) ? await find(env, await hmac(env.SESSION_SECRET, t)) : null;
  if (!b) return fail('not_found', 404);
  const today = kyivToday();
  return json({ booking: { ref: b.id.slice(0, 8).toUpperCase(), title: b.title, slug: b.slug, check_in: b.check_in, check_out: b.check_out, nights: nights(b.check_in, b.check_out), guests: b.guests,
    total_minor: b.total_minor, currency: b.currency, status: b.status, can_cancel: (b.status === 'confirmed' || b.status === 'pending') && b.check_in > today } });
};

// POST { token }: скасувати майбутнє бронювання за посиланням (як «Скасувати» в кабінеті).
export const onRequestPost: PagesFunction<Env> = async ({ env, request, waitUntil }) => {
  const bad = ready(env); if (bad) return bad;
  if (!sameOrigin(request)) return fail('forbidden', 403);
  const rl = await rateLimit(env, request, 'manage', 30, 600); if (rl) return rl;
  const b = await body(request); if (!b) return fail('invalid_body');
  const t = str(b, 'token'); if (!TOK.test(t)) return fail('not_found', 404);
  const h = await hmac(env.SESSION_SECRET, t), x = await find(env, h);
  if (!x) return fail('not_found', 404);
  const r = await env.DB.prepare(`UPDATE bookings SET status='cancelled',cancelled_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE manage_token_hash=? AND status IN ('pending','confirmed') AND check_in>?`).bind(h, kyivToday()).run();
  if (r.meta.changes !== 1) return fail('cannot_cancel', 409);
  waitUntil(notifyOwner(env, ownerCancelMail(new URL(request.url).origin, { ...x, ref: x.id.slice(0, 8).toUpperCase(), nights: nights(x.check_in, x.check_out), name: x.guest_name || 'Гість', by: 'guest' })));
  return json({ ok: true });
};
