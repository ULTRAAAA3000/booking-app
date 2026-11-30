import { Env, json, fail, ready, sameOrigin, body, str, EMAIL } from '../../_lib/core';
import { protect, rateLimit } from '../../_lib/guard';
import { mailOn, sendAuthLink } from '../../_lib/mail';

// POST { email, purpose: 'login' | 'reset' }: надіслати посилання для входу без пароля або для нового пароля.
// Відповідь однакова, чи є такий акаунт, чи ні (не підказуємо, які адреси зареєстровані).
export const onRequestPost: PagesFunction<Env> = async ({ env, request, waitUntil }) => {
  const bad = ready(env); if (bad) return bad;
  if (!sameOrigin(request)) return fail('forbidden', 403);
  const b = await body(request); if (!b) return fail('invalid_body');
  const g = await protect(env, request, b, 'link', 10, 600); if (g) return g;
  const email = str(b, 'email').toLowerCase(), purpose = b.purpose === 'reset' ? 'reset' : 'login';
  if (!EMAIL.test(email) || email.length > 254) return fail('invalid_email');
  if (!mailOn(env)) return fail('mail_off', 503);
  const rl = await rateLimit(env, request, 'link_email', 3, 900, email); if (rl) return rl; // не засипати чужу пошту листами
  waitUntil(sendAuthLink(env, request, email, purpose));
  return json({ ok: true });
};
