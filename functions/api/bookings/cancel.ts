import { Env, json, fail, body, str, needUser, kyivToday, nights } from '../../_lib/core';
import { notifyOwner, ownerCancelMail } from '../../_lib/mail';

export const onRequestPost: PagesFunction<Env> = async ({ env, request, waitUntil }) => {
  const a = await needUser(env, request, true); if (a.res) return a.res;
  const b = await body(request); if (!b) return fail('invalid_body');
  const r = await env.DB.prepare(`UPDATE bookings SET status='cancelled',cancelled_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE id=? AND user_id=? AND status IN ('pending','confirmed') AND check_in>?`).bind(str(b, 'id'), a.user.id, kyivToday()).run();
  if (r.meta.changes !== 1) return fail('cannot_cancel', 409);
  const x = await env.DB.prepare('SELECT b.id,p.title,b.check_in,b.check_out,b.guests,b.total_minor,b.currency,b.guest_name FROM bookings b JOIN properties p ON p.id=b.property_id WHERE b.id=?').bind(str(b, 'id'))
    .first<{ id: string; title: string; check_in: string; check_out: string; guests: number; total_minor: number; currency: string; guest_name: string | null }>();
  if (x) waitUntil(notifyOwner(env, ownerCancelMail(new URL(request.url).origin, { ...x, ref: x.id.slice(0, 8).toUpperCase(), nights: nights(x.check_in, x.check_out), name: x.guest_name || a.user.name, by: 'guest' })));
  return json({ ok: true });
};
