import { Env, json, fail, ready, sameOrigin, body, str, hmac, kyivToday, nights, cancelFee, cancelText } from '../../_lib/core';
import { rateLimit } from '../../_lib/guard';
import { notifyOwner, ownerCancelMail } from '../../_lib/mail';

const TOK = /^[0-9a-f]{64}$/;
interface Row { id: string; title: string; slug: string; check_in: string; check_out: string; guests: number; total_minor: number; currency: string; status: string; guest_name: string | null; cancel_free_days: number; cancel_fee_pct: number; cancel_fee_minor: number }
const find = (env: Env, h: string) => env.DB.prepare(`SELECT b.id,p.title,p.slug,b.check_in,b.check_out,b.guests,b.total_minor,b.currency,b.status,b.guest_name,p.cancel_free_days,p.cancel_fee_pct,b.cancel_fee_minor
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
    total_minor: b.total_minor, currency: b.currency, status: b.status, cancel_text: cancelText(b), cancel_fee_minor: b.status === 'cancelled' ? b.cancel_fee_minor : cancelFee(b, b.check_in, b.total_minor), can_cancel: (b.status === 'confirmed' || b.status === 'pending') && b.check_in > today } });
};

// POST { token, confirm_fee? }: скасувати майбутнє бронювання за посиланням (як «Скасувати» в кабінеті; про штраф див. cancel.ts).
export const onRequestPost: PagesFunction<Env> = async ({ env, request, waitUntil }) => {
  const bad = ready(env); if (bad) return bad;
  if (!sameOrigin(request)) return fail('forbidden', 403);
  const rl = await rateLimit(env, request, 'manage', 30, 600); if (rl) return rl;
  const b = await body(request); if (!b) return fail('invalid_body');
  const t = str(b, 'token'); if (!TOK.test(t)) return fail('not_found', 404);
  const h = await hmac(env.SESSION_SECRET, t), x = await find(env, h);
  if (!x) return fail('not_found', 404);
  const fee = cancelFee(x, x.check_in, x.total_minor);
  if ((x.status === 'confirmed' || x.status === 'pending') && x.check_in > kyivToday() && fee > 0 && b.confirm_fee !== true) return json({ error: 'fee_required', fee_minor: fee }, 409);
  const r = await env.DB.prepare(`UPDATE bookings SET status='cancelled',cancel_fee_minor=?,cancelled_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE manage_token_hash=? AND status IN ('pending','confirmed') AND check_in>?`).bind(fee, h, kyivToday()).run();
  if (r.meta.changes !== 1) return fail('cannot_cancel', 409);
  waitUntil(notifyOwner(env, ownerCancelMail(new URL(request.url).origin, { ...x, ref: x.id.slice(0, 8).toUpperCase(), nights: nights(x.check_in, x.check_out), name: x.guest_name || 'Гість', by: 'guest', fee_minor: fee })));
  return json({ ok: true, fee_minor: fee });
};
