import { Env } from '../_lib/core';

// Фото осель із R2: /img/properties/<id>/<uuid>.<ext>. Імена файлів унікальні, тому кеш безстроковий.
export const onRequestGet: PagesFunction<Env, 'path'> = async ({ env, params }) => {
  const key = (Array.isArray(params.path) ? params.path : [params.path]).join('/');
  if (!env.IMAGES || !/^properties\/\d+\/[\w-]+\.(jpe?g|png|webp)$/.test(key)) return new Response('Not found', { status: 404 });
  const o = await env.IMAGES.get(key);
  if (!o) return new Response('Not found', { status: 404 });
  const h = new Headers();
  o.writeHttpMetadata(h);
  h.set('etag', o.httpEtag);
  h.set('cache-control', 'public, max-age=31536000, immutable');
  h.set('x-content-type-options', 'nosniff');
  return new Response(o.body, { headers: h });
};
