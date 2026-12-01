import { Env, json, fail, body, str, needUser, kyivToday, nights, cancelFee } from '../../_lib/core';
import { notifyOwner, ownerCancelMail } from '../../_lib/mail';

type Row = { id: string; title: string; check_in: string; check_out: string; guests: number; total_minor: number; currency: string; guest_name: string | null; cancel_free_days: number; cancel_fee_pct: number };

// POST { id, confirm_fee? }: скасування з кабінету. Якщо за правилами оселі при скасуванні утримується штраф, без confirm_fee відповідь 409 fee_required з сумою
// (оплати на сайті ще немає: штраф лише фіксується в бронюванні, власник розраховується з гостем сам).
export const onRequestPost: PagesFunction<Env> = async ({ env, request, waitUntil }) => {
  const a = await needUser(env, request, true); if (a.res) return a.res;
  const b = await body(request); if (!b) return fail('invalid_body');
  const x = await env.DB.prepare(`SELECT b.id,p.title,b.check_in,b.check_out,b.guests,b.total_minor,b.currency,b.guest_name,p.cancel_free_days,p.cancel_fee_pct
    FROM bookings b JOIN properties p ON p.id=b.property_id WHERE b.id=? AND b.user_id=? AND b.status IN ('pending','confirmed') AND b.check_in>?`).bind(str(b, 'id'), a.user.id, kyivToday()).first<Row>();
  if (!x) return fail('cannot_cancel', 409);
  const fee = cancelFee(x, x.check_in, x.total_minor);
  if (fee > 0 && b.confirm_fee !== true) return json({ error: 'fee_required', fee_minor: fee }, 409);
  const r = await env.DB.prepare(`UPDATE bookings SET status='cancelled',cancel_fee_minor=?,cancelled_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE id=? AND user_id=? AND status IN ('pending','confirmed') AND check_in>?`).bind(fee, x.id, a.user.id, kyivToday()).run();
  if (r.meta.changes !== 1) return fail('cannot_cancel', 409);
  waitUntil(notifyOwner(env, ownerCancelMail(new URL(request.url).origin, { ...x, ref: x.id.slice(0, 8).toUpperCase(), nights: nights(x.check_in, x.check_out), name: x.guest_name || a.user.name, by: 'guest', fee_minor: fee })));
  return json({ ok: true, fee_minor: fee });
};
