import { Env, json, ready } from '../_lib/core';

// GET /api/live -> «відбитки» публічних даних для живого оновлення сторінок без перезавантаження.
//   catalog: оселі (публікація, правки, ціни, рейтинг), фото, зручності, сезонні ціни, регіони;
//   avail: зайнятість дат (активні бронювання й закриті дати).
// Відповідь однакова для всіх і кешується на краю на 4 секунди, тож опитування раз на 6 с від багатьох відвідувачів дає майже один запит до бази за раз.
export const onRequestGet: PagesFunction<Env> = async ({ env, request, waitUntil }) => {
  const bad = ready(env); if (bad) return bad;
  const key = new Request(`${new URL(request.url).origin}/_edge/live`), hit = await caches.default.match(key);
  if (hit) return hit;
  const [p, ph, am, pr, rg, bk, bl] = await env.DB.batch([
    env.DB.prepare("SELECT COUNT(*) AS n,COALESCE(MAX(updated_at),'') AS u,COALESCE(SUM(rating_count),0) AS rc,COALESCE(SUM(rating_avg),0) AS ra FROM properties WHERE is_published=1 AND deleted_at IS NULL"),
    env.DB.prepare('SELECT COUNT(*) AS n,COALESCE(MAX(id),0) AS m,COALESCE(SUM(sort_order),0) AS s,COALESCE(SUM(is_cover),0) AS c,COUNT(thumb_key) AS t,COALESCE(SUM(length(COALESCE(url,\'\')||COALESCE(r2_key,\'\'))),0) AS l FROM property_photos'),
    env.DB.prepare('SELECT COUNT(*) AS n,COALESCE(SUM(property_id*31+amenity_id),0) AS s FROM property_amenities'),
    env.DB.prepare('SELECT COUNT(*) AS n,COALESCE(MAX(id),0) AS m FROM price_rules'),
    env.DB.prepare('SELECT COUNT(*) AS n,COALESCE(SUM(length(name)),0) AS l FROM regions'),
    env.DB.prepare("SELECT COUNT(*) AS n,COALESCE(MAX(updated_at),'') AS u FROM bookings WHERE status IN ('pending','confirmed')"),
    env.DB.prepare("SELECT COUNT(*) AS n,COALESCE(SUM(CAST(strftime('%s',start_date) AS INTEGER)+CAST(strftime('%s',end_date) AS INTEGER)),0) AS s FROM availability_blocks"),
  ]);
  const v = (r: D1Result<unknown>) => Object.values((r.results[0] ?? {}) as Record<string, unknown>).join('.');
  const res = json({ catalog: [p, ph, am, pr, rg].map(v).join('|'), avail: [bk, bl].map(v).join('|') }, 200, { 'cache-control': 'public, max-age=4' });
  waitUntil(caches.default.put(key, res.clone()));
  return res;
};
