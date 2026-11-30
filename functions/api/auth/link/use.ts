import { Env, json, fail, ready, sameOrigin, body, str, hmac, hashPassword, startSession } from '../../../_lib/core';
import { rateLimit } from '../../../_lib/guard';

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')", TOK = /^[0-9a-f]{64}$/;
const alive = (h: string, env: Env) => env.DB.prepare(`SELECT purpose FROM magic_links WHERE token_hash=? AND used_at IS NULL AND expires_at>${NOW}`).bind(h).first<{ purpose: string }>();

// GET ?t=токен: що це за посилання (вхід чи новий пароль), не витрачаючи його. Потрібно сторінці link.html, щоб показати кнопку або форму.
// Саме посилання нічого не робить за GET: поштові сканери, які відкривають листи, не можуть його спалити.
export const onRequestGet: PagesFunction<Env> = async ({ env, request }) => {
  const bad = ready(env); if (bad) return bad;
  const rl = await rateLimit(env, request, 'link_use', 30, 600); if (rl) return rl;
  const t = new URL(request.url).searchParams.get('t') ?? '';
  const row = TOK.test(t) ? await alive(await hmac(env.SESSION_SECRET, t), env) : null;
  return row ? json({ purpose: row.purpose }) : fail('link_invalid', 404);
};

// POST { token, password? }: вхід за посиланням (login) або новий пароль (reset: потрібен password). Посилання одноразове.
// Перехід за посиланням доводить володіння поштою, тому e-mail стає підтвердженим. Після reset усі інші входи завершуються.
export const onRequestPost: PagesFunction<Env> = async ({ env, request }) => {
  const bad = ready(env); if (bad) return bad;
  if (!sameOrigin(request)) return fail('forbidden', 403);
  const rl = await rateLimit(env, request, 'link_use', 30, 600); if (rl) return rl;
  const b = await body(request); if (!b) return fail('invalid_body');
  const t = str(b, 'token'), pw = typeof b.password === 'string' ? b.password : '';
  if (!TOK.test(t)) return fail('link_invalid', 404);
  const h = await hmac(env.SESSION_SECRET, t), row = await alive(h, env);
  if (!row) return fail('link_invalid', 404);
  if (row.purpose === 'reset' && (pw.length < 8 || pw.length > 200)) return fail('invalid_password'); // посилання при цьому не витрачається
  const used = await env.DB.prepare(`UPDATE magic_links SET used_at=${NOW} WHERE token_hash=? AND used_at IS NULL AND expires_at>${NOW} RETURNING email`).bind(h).first<{ email: string }>();
  if (!used) return fail('link_invalid', 404); // паралельний запит уже витратив посилання
  const u = await env.DB.prepare('SELECT id,name,email,role FROM users WHERE email=? AND deleted_at IS NULL').bind(used.email).first<{ id: string; name: string; email: string; role: string }>();
  if (!u) return fail('link_invalid', 404);
  const reset = row.purpose === 'reset';
  await env.DB.batch(reset ? [
    env.DB.prepare(`UPDATE users SET password_hash=?,email_verified_at=COALESCE(email_verified_at,${NOW}),last_login_at=${NOW},updated_at=${NOW} WHERE id=?`).bind(await hashPassword(pw), u.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(u.id),
    env.DB.prepare(`UPDATE magic_links SET used_at=${NOW} WHERE email=? AND used_at IS NULL`).bind(u.email), // решта посилань цієї адреси втрачає чинність
  ] : [
    env.DB.prepare(`UPDATE users SET email_verified_at=COALESCE(email_verified_at,${NOW}),last_login_at=${NOW} WHERE id=?`).bind(u.id),
  ]);
  return json({ purpose: row.purpose, user: { id: u.id, name: u.name, email: u.email, role: u.role, verified: true } }, 200, { 'set-cookie': await startSession(env, request, u.id) });
};
