import { Env, ready } from '../_lib/core';
import { rateLimit } from '../_lib/guard';

// Аналітика воронки без cookie та без IP: sid живе у sessionStorage браузера. Записуються лише дозволені поля.
const TYPES = new Set(['pv', 'search', 'view_property', 'book_start', 'book_ok', 'dur']);
const META: Record<string, 'num' | 'str'> = { q: 'str', region: 'str', type: 'str', guests: 'num', dates: 'num', n: 'num', ms: 'num', src: 'str' };

export const onRequestPost: PagesFunction<Env> = async ({ env, request }) => {
  if (ready(env)) return new Response(null, { status: 204 });
  let b: Record<string, unknown>;
  try { b = JSON.parse((await request.text()).slice(0, 2000)); } catch { return new Response(null, { status: 204 }); }
  const sid = typeof b.sid === 'string' && /^[a-z0-9]{8,40}$/.test(b.sid) ? b.sid : '', type = typeof b.type === 'string' ? b.type : '';
  if (!sid || !TYPES.has(type)) return new Response(null, { status: 204 });
  if (await rateLimit(env, request, 'track', 300, 600)) return new Response(null, { status: 204 });
  const meta: Record<string, string | number> = {}, m = (b.meta && typeof b.meta === 'object' ? b.meta : {}) as Record<string, unknown>;
  for (const [k, t] of Object.entries(META)) { const v = m[k]; if (t === 'num' && typeof v === 'number' && Number.isFinite(v)) meta[k] = Math.min(Math.max(Math.round(v), 0), 86_400_000); if (t === 'str' && typeof v === 'string') meta[k] = v.slice(0, 60); }
  const path = typeof b.path === 'string' ? b.path.slice(0, 100) : null, slug = typeof b.slug === 'string' && /^[a-z0-9-]{2,80}$/.test(b.slug) ? b.slug : null;
  await env.DB.prepare('INSERT INTO events (sid,type,path,property_slug,meta) VALUES (?,?,?,?,?)').bind(sid, type, path, slug, Object.keys(meta).length ? JSON.stringify(meta) : null).run();
  if (Math.random() < 0.01) await env.DB.prepare('DELETE FROM events WHERE created_at<?').bind(new Date(Date.now() - 180 * 864e5).toISOString()).run();
  return new Response(null, { status: 204 });
};
