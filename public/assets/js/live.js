/* Живі оновлення публічних сторінок: раз на 6 с питаємо /api/live (спільний «відбиток» каталогу й зайнятості дат).
   Змінився відбиток: викликаємо підписників Live.on(fn), fn({catalog, avail}); кожна сторінка оновлює себе на місці. Пауза, коли вкладка прихована. */
(()=>{
let tok=null;const subs=[];
window.Live={on:fn=>subs.push(fn)};
async function poll(){if(document.hidden)return;try{const r=await fetch("/api/live",{credentials:"same-origin"});if(!r.ok)return;const j=await r.json();
if(tok){const ch={catalog:j.catalog!==tok.catalog,avail:j.avail!==tok.avail};if(ch.catalog||ch.avail)subs.forEach(f=>{try{f(ch)}catch(e){}})}tok=j}catch(e){}}
setInterval(poll,6000);poll();
document.addEventListener("visibilitychange",()=>{if(!document.hidden)poll()});
if(window.BroadcastChannel){const b=new BroadcastChannel("live");b.onmessage=()=>setTimeout(poll,4500)} /* зміни з адмінки в цьому ж браузері підхоплюються відразу після короткого кешу */
})();
