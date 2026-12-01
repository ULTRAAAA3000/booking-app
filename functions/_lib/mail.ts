import { Env, hmac } from './core';

export const mailOn = (env: Env) => !!(env.RESEND_API_KEY && env.MAIL_FROM);
export const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

// Відправка через Resend (https://resend.com/docs/api-reference/emails/send-email). Без RESEND_API_KEY і MAIL_FROM нічого не робить.
export async function sendMail(env: Env, m: { to: string | string[]; subject: string; html: string; text: string; replyTo?: string }): Promise<boolean> {
  if (!mailOn(env)) return false;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: env.MAIL_FROM, to: m.to, subject: m.subject, html: m.html, text: m.text, ...(m.replyTo ? { reply_to: m.replyTo } : {}) }),
    });
    if (!r.ok) console.error('resend', r.status, await r.text());
    return r.ok;
  } catch (e) { console.error('resend', e); return false; }
}

// ---- оформлення листів (стиль сайту: персиковий фон, біла картка, чорна кнопка) ----
const MONTHS = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
export const fd = (s: string) => `${Number(s.slice(8, 10))} ${MONTHS[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`;
export const money = (minor: number, cur: string) => { const [i, f] = (minor / 100).toFixed(minor % 100 ? 2 : 0).split('.'); return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}${f ? ',' + f : ''} ${cur === 'UAH' ? '₴' : cur}`; };
const rows = (r: [string, string][]) => `<table role="presentation" style="width:100%;border-collapse:collapse;margin:18px 0">${r.map(([k, v]) =>
  `<tr><td style="padding:9px 0;border-top:1px solid #f1e8e2;color:#8a7f83;font-size:14px">${esc(k)}</td><td style="padding:9px 0;border-top:1px solid #f1e8e2;font-size:14px;text-align:right">${esc(v)}</td></tr>`).join('')}</table>`;
const layout = (title: string, inner: string, btn?: { href: string; label: string }) => `<!doctype html><html lang="uk"><body style="margin:0;background:#f7d9c6;padding:28px 12px;font-family:Manrope,Arial,sans-serif;color:#1d1a1c">
<div style="max-width:520px;margin:0 auto"><div style="font-size:22px;font-weight:300;margin:0 0 14px 6px">BookingApp</div>
<div style="background:#fff;border-radius:22px;padding:30px 28px"><h1 style="font:400 26px Georgia,serif;margin:0 0 14px">${esc(title)}</h1>
<div style="font-size:15px;line-height:1.65;color:#5c5156">${inner}</div>${btn ? `<a href="${esc(btn.href)}" style="display:inline-block;margin-top:20px;background:#000;color:#fff;text-decoration:none;font-weight:600;font-size:15px;padding:14px 28px;border-radius:26px">${esc(btn.label)}</a>` : ''}</div>
<p style="font-size:12px;color:#8a7f83;margin:14px 6px 0">Це автоматичний лист від BookingApp.</p></div></body></html>`;

// ---- підтвердження e-mail ----
// Токен у листі, у базі лише його HMAC. cooldownMin: не надсилати знову, якщо лист уже йшов нещодавно.
export async function sendVerification(env: Env, req: Request, u: { id: string; name: string; email: string }, cooldownMin = 10): Promise<'sent' | 'wait' | 'failed' | 'off'> {
  if (!mailOn(env) || !u.email || u.email.endsWith('.invalid')) return 'off';
  try { return await sendVerificationMail(env, req, u, cooldownMin); } catch (e) { console.error('verification', e); return 'failed'; } // збій пошти чи бази не повинен ламати реєстрацію й вхід
}
async function sendVerificationMail(env: Env, req: Request, u: { id: string; name: string; email: string }, cooldownMin: number): Promise<'sent' | 'wait' | 'failed'> {
  const recent = await env.DB.prepare("SELECT 1 FROM email_verifications WHERE user_id=? AND created_at>strftime('%Y-%m-%dT%H:%M:%fZ','now',?)").bind(u.id, `-${cooldownMin} minutes`).first();
  if (recent) return 'wait';
  const token = [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join('');
  await env.DB.prepare('INSERT INTO email_verifications (token_hash,user_id,email,expires_at) VALUES (?,?,?,?)')
    .bind(await hmac(env.SESSION_SECRET, token), u.id, u.email, new Date(Date.now() + 48 * 36e5).toISOString()).run();
  if (Math.random() < 0.02) await env.DB.prepare("DELETE FROM email_verifications WHERE expires_at<strftime('%Y-%m-%dT%H:%M:%fZ','now','-7 days')").run(); // прибирання старих токенів
  const link = `${new URL(req.url).origin}/api/auth/verify?t=${token}`;
  const ok = await sendMail(env, {
    to: u.email, subject: 'Підтвердіть e-mail — BookingApp',
    html: layout('Підтвердіть e-mail', `<p>Вітаємо, ${esc(u.name)}! Натисніть кнопку, щоб підтвердити цю адресу. Посилання діє 48 годин.</p><p>Якщо ви не реєструвались на BookingApp, просто проігноруйте цей лист.</p>`, { href: link, label: 'Підтвердити e-mail' }),
    text: `Вітаємо, ${u.name}! Підтвердіть e-mail за посиланням (діє 48 годин): ${link}\n\nЯкщо ви не реєструвались на BookingApp, проігноруйте цей лист.`,
  });
  return ok ? 'sent' : 'failed';
}

// ---- вхід за посиланням і відновлення пароля ----
// Токен у листі, у базі лише його HMAC (magic_links). Для невідомої адреси нічого не надсилається, а відповідь API від цього не залежить.
export async function sendAuthLink(env: Env, req: Request, email: string, purpose: 'login' | 'reset'): Promise<'sent' | 'wait' | 'failed' | 'none'> {
  if (!mailOn(env) || email.endsWith('.invalid')) return 'none';
  try {
    const u = await env.DB.prepare('SELECT name FROM users WHERE email=? AND deleted_at IS NULL').bind(email).first<{ name: string }>();
    if (!u) return 'none';
    const recent = await env.DB.prepare("SELECT 1 FROM magic_links WHERE email=? AND created_at>strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 minutes')").bind(email).first();
    if (recent) return 'wait';
    const token = [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join(''), reset = purpose === 'reset', min = reset ? 60 : 15;
    await env.DB.prepare('INSERT INTO magic_links (token_hash,email,purpose,expires_at) VALUES (?,?,?,?)')
      .bind(await hmac(env.SESSION_SECRET, token), email, purpose, new Date(Date.now() + min * 60000).toISOString()).run();
    if (Math.random() < 0.02) await env.DB.prepare("DELETE FROM magic_links WHERE expires_at<strftime('%Y-%m-%dT%H:%M:%fZ','now','-7 days')").run(); // прибирання старих токенів
    const link = `${new URL(req.url).origin}/link.html?t=${token}`, life = reset ? '1 годину' : '15 хвилин';
    const ok = await sendMail(env, {
      to: email, subject: reset ? 'Відновлення пароля — BookingApp' : 'Вхід за посиланням — BookingApp',
      html: layout(reset ? 'Відновлення пароля' : 'Вхід без пароля',
        `<p>Вітаємо, ${esc(u.name)}! ${reset ? 'Натисніть кнопку, щоб задати новий пароль.' : 'Натисніть кнопку, щоб увійти без пароля.'} Посилання діє ${life} і спрацює один раз.</p><p>${reset ? 'Якщо ви не просили змінити пароль, проігноруйте цей лист: поточний пароль залишиться чинним.' : 'Якщо ви не просили вхід, проігноруйте цей лист: ваш акаунт у безпеці.'}</p>`,
        { href: link, label: reset ? 'Задати новий пароль' : 'Увійти' }),
      text: `Вітаємо, ${u.name}! ${reset ? 'Новий пароль можна задати' : 'Увійти без пароля можна'} за посиланням (діє ${life}, один раз): ${link}\n\nЯкщо ви цього не просили, проігноруйте лист.`,
    });
    return ok ? 'sent' : 'failed';
  } catch (e) { console.error('auth_link', e); return 'failed'; } // збій пошти чи бази не повинен змінювати відповідь API
}

// ---- підтвердження бронювання гостю ----
export function bookingMail(origin: string, b: { ref: string; title: string; check_in: string; check_out: string; nights: number; guests: number; total_minor: number; currency: string; name: string; account: boolean; manage?: string }) {
  const r: [string, string][] = [['Номер бронювання', b.ref], ['Оселя', b.title], ['Заїзд', fd(b.check_in)], ['Виїзд', fd(b.check_out)], ['Ночей / гостей', `${b.nights} / ${b.guests}`], ['Разом', money(b.total_minor, b.currency)]];
  return {
    subject: `Бронювання ${b.ref} прийнято: ${b.title}`,
    html: layout('Бронювання прийнято', `<p>Дякуємо, ${esc(b.name)}! Ваше замовлення прийнято. Збережіть номер бронювання.</p>${rows(r)}<p style="font-size:13px">Оплата поки не потрібна: її підключимо наступним етапом.${b.account || !b.manage ? '' : ' Ви бронювали без акаунта: переглянути або скасувати бронювання можна за кнопкою нижче, тож збережіть цей лист.'}</p>`,
      b.account ? { href: `${origin}/account.html#bookings`, label: 'Мої бронювання' } : b.manage ? { href: b.manage, label: 'Керувати бронюванням' } : undefined),
    text: `Дякуємо, ${b.name}! Бронювання прийнято.\n\n${r.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nОплата поки не потрібна: її підключимо наступним етапом.${!b.account && b.manage ? `\n\nПереглянути або скасувати бронювання: ${b.manage}` : ''}`,
  };
}

// ---- сповіщення власнику: нова бронь, скасування, повідомлення з контактів ----
// Куди: листом на NOTIFY_TO (якщо не задано, на CONTACT_TO) і/або в Telegram-чат NOTIFY_TELEGRAM_CHAT_ID від бота TELEGRAM_BOT_TOKEN. Без жодного з цих налаштувань нічого не робить.
const ownerTo = (env: Env) => (env.NOTIFY_TO || env.CONTACT_TO || '').split(',').map((x) => x.trim()).filter(Boolean);
export async function notifyOwner(env: Env, m: { subject: string; html: string; text: string; replyTo?: string }): Promise<void> {
  const to = ownerTo(env), jobs: Promise<unknown>[] = [];
  if (to.length) jobs.push(sendMail(env, { to, ...m }));
  if (env.TELEGRAM_BOT_TOKEN && env.NOTIFY_TELEGRAM_CHAT_ID) jobs.push(fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: env.NOTIFY_TELEGRAM_CHAT_ID, text: `${m.subject}\n\n${m.text}`.slice(0, 4000), disable_web_page_preview: true }),
  }).then(async (r) => { if (!r.ok) console.error('telegram_notify', r.status, await r.text()); }).catch((e) => console.error('telegram_notify', e)));
  await Promise.all(jobs);
}
type Stay = { ref: string; title: string; check_in: string; check_out: string; nights: number; guests: number; total_minor: number; currency: string };
export function ownerBookingMail(origin: string, b: Stay & { name: string; email: string; phone: string; note?: string }) {
  const r: [string, string][] = [['Номер', b.ref], ['Оселя', b.title], ['Заїзд', fd(b.check_in)], ['Виїзд', fd(b.check_out)], ['Ночей / гостей', `${b.nights} / ${b.guests}`], ['Разом', money(b.total_minor, b.currency)],
    ['Гість', b.name], ['E-mail', b.email], ['Телефон', b.phone], ...(b.note ? [['Коментар', b.note] as [string, string]] : [])];
  return {
    subject: `Нова бронь ${b.ref}: ${b.title}`, replyTo: b.email,
    html: layout('Нове бронювання', `${rows(r)}<p style="font-size:13px">Щоб написати гостю, натисніть «Відповісти»: лист піде на ${esc(b.email)}.</p>`, { href: `${origin}/admin`, label: 'Відкрити адмінку' }),
    text: r.map(([k, v]) => `${k}: ${v}`).join('\n'),
  };
}
export function ownerCancelMail(origin: string, b: Stay & { name: string; by: 'guest'; fee_minor?: number }) {
  const r: [string, string][] = [['Номер', b.ref], ['Оселя', b.title], ['Заїзд', fd(b.check_in)], ['Виїзд', fd(b.check_out)], ['Гість', b.name], ['Сума', money(b.total_minor, b.currency)],
    ...(b.fee_minor ? [['Штраф за скасування', money(b.fee_minor, b.currency)] as [string, string]] : [])];
  return {
    subject: `Скасовано бронь ${b.ref}: ${b.title}`,
    html: layout('Гість скасував бронювання', `${rows(r)}<p style="font-size:13px">Дати знову вільні, календар для booking.com оновиться автоматично.</p>`, { href: `${origin}/admin`, label: 'Відкрити адмінку' }),
    text: r.map(([k, v]) => `${k}: ${v}`).join('\n'),
  };
}

export function ownerReviewMail(origin: string, b: { title: string; author: string; rating: number; body: string | null }) {
  const r: [string, string][] = [['Оселя', b.title], ['Автор', b.author], ['Оцінка', '★'.repeat(b.rating) + ` (${b.rating}/5)`], ['Текст', b.body || '—']];
  return {
    subject: `Відгук чекає перевірки: ${b.title}`,
    html: layout('Новий відгук на модерації', `${rows(r)}<p style="font-size:13px">Відгук від гостя без акаунта не показується на сайті, доки ви його не схвалите.</p>`, { href: `${origin}/admin#reviews`, label: 'Перевірити відгук' }),
    text: r.map(([k, v]) => `${k}: ${v}`).join('\n') + `\n\nСхвалити або видалити: ${origin}/admin#reviews`,
  };
}

// ---- повідомлення з форми контактів нам ----
export const TOPICS: Record<string, string> = { booking: 'Бронювання', stay: 'Питання про оселю', host: 'Розмістити оселю', other: 'Інше' };
export function contactMail(m: { name: string; email: string; phone: string; topic: string; message: string }) {
  const r: [string, string][] = [['Тема', TOPICS[m.topic]], ['Ім\'я', m.name], ['E-mail', m.email], ['Телефон', m.phone || '—']];
  return {
    subject: `Нове повідомлення: ${TOPICS[m.topic]}`,
    html: layout('Нове повідомлення з сайту', `${rows(r)}<p style="white-space:pre-line;color:#1d1a1c">${esc(m.message)}</p><p style="font-size:13px">Щоб відповісти, просто натисніть «Відповісти»: лист піде на ${esc(m.email)}.</p>`),
    text: `${r.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${m.message}`,
  };
}
