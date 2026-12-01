import { Env, json } from './_lib/core';

// Будь-який необроблений виняток у функціях API повертається як JSON { error: 'server_error' } (а не HTML-сторінка Cloudflare), деталі лише в логах.
export const onRequest: PagesFunction<Env> = async ({ next, request }) => {
  try { return await next(); } catch (e) {
    console.error('api', request.method, new URL(request.url).pathname, e);
    if (/no such (column|table)/i.test(String(e))) { // код розгорнуто, а міграції в базі ще не застосовано
      console.error('МІГРАЦІЇ НЕ ЗАСТОСОВАНО: виконайте npm run db:migrate:remote (' + String(e).slice(0, 160) + ')');
      return json({ error: 'migrations_pending' }, 503);
    }
    return json({ error: 'server_error' }, 500);
  }
};
