/* Керування бронюванням за посиланням із листа (для гостя без акаунта): перегляд і скасування майбутнього бронювання. */
(()=>{
const $=s=>document.querySelector(s),box=$("#mg"),t=new URLSearchParams(location.search).get("t")||"";
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const MON=["січня","лютого","березня","квітня","травня","червня","липня","серпня","вересня","жовтня","листопада","грудня"];
const fd=s=>{const d=new Date(s+"T00:00:00");return d.getDate()+" "+MON[d.getMonth()]+" "+d.getFullYear()};
const fmt=m=>(m/100).toLocaleString("uk-UA")+" ₴";
const ST={confirmed:"Прийнято",cancelled:"Скасовано",completed:"Завершено",pending:"Очікує"};
const EM={cannot_cancel:"Це бронювання вже не можна скасувати",too_many_requests:"Забагато спроб. Зачекайте кілька хвилин",server_error:"Помилка на сервері. Спробуйте пізніше",forbidden:"Запит заборонено. Оновіть сторінку й спробуйте ще раз",network:"Сервер недоступний. Спробуйте пізніше"};
const api=async body=>{try{const r=await fetch("/api/bookings/manage"+(body?"":"?t="+encodeURIComponent(t)),{method:body?"POST":"GET",credentials:"same-origin",headers:{"content-type":"application/json"},body:body?JSON.stringify(body):undefined});const d=await r.json().catch(()=>({}));return{ok:r.ok,status:r.status,...d}}catch(e){return{ok:false,error:"network"}}};
const bad=()=>{box.innerHTML='<div class="bcard"><h1>Посилання недійсне</h1><p>Бронювання за цим посиланням не знайдено. Скористайтесь посиланням із листа підтвердження або напишіть нам.</p><div class="mgb"><a class="pr2" href="contacts.html">Написати нам</a></div></div>'};
function paint(b,msg){
const can=b.can_cancel,st=b.status=="cancelled";
box.innerHTML=`<div class="bcard"><h1>Ваше бронювання</h1><p class="mgs">№ <b>${esc(b.ref)}</b> · ${esc(ST[b.status]||b.status)}</p>
<div class="brw"><span>Оселя</span><a href="index.html#stay=${esc(b.slug)}">${esc(b.title)}</a></div><div class="brw"><span>Заїзд</span>${fd(b.check_in)}</div><div class="brw"><span>Виїзд</span>${fd(b.check_out)}</div><div class="brw"><span>Ночей / гостей</span>${b.nights} / ${b.guests}</div><div class="brw tt"><span>Разом</span>${fmt(b.total_minor)}</div>
<div class="aer" id="mge" style="margin-top:12px">${esc(msg||"")}</div>
<div class="mgb" id="mga">${can?'<button type="button" class="dng" id="mgc">Скасувати бронювання</button>':""}<a class="${can?"":"pr2"}" href="stays.html">Усі оселі</a></div>
<p class="mgn">${st?"Бронювання скасовано, дати знову вільні."+(b.cancel_fee_minor?" За правилами оселі утримується "+fmt(b.cancel_fee_minor)+": власник зв'яжеться з вами щодо розрахунку.":""):can?esc(b.cancel_text||"Скасувати можна до дати заїзду.")+(b.cancel_fee_minor?" Якщо скасувати сьогодні, утримується "+fmt(b.cancel_fee_minor)+".":"")+" Щоб змінити дати, скасуйте це бронювання й створіть нове.":"Скасувати це бронювання онлайн уже не можна. Якщо потрібна допомога, напишіть нам на сторінці «Контакти»."}</p></div>`;
const c=$("#mgc");if(!c)return;
const go=async fee=>{const r=await api({token:t,confirm_fee:fee||undefined});
if(r.error=="fee_required"){$("#mge").textContent="За правилами оселі при скасуванні утримується "+fmt(r.fee_minor)+". Власник зв'яжеться з вами щодо розрахунку.";$("#mga").innerHTML='<button type="button" class="dng" id="mgf">Скасувати зі штрафом</button><button type="button" id="mgk">Залишити</button>';$("#mgk").addEventListener("click",()=>paint(b));$("#mgf").addEventListener("click",e=>{e.target.disabled=true;go(true)});return}
if(r.ok||r.error=="cannot_cancel"){const x=await api();return x.ok?paint(x.booking,r.ok?"":EM.cannot_cancel):bad()}
if(r.error=="not_found")return bad();paint(b,EM[r.error]||"Щось пішло не так. Спробуйте ще раз.")};
c.addEventListener("click",()=>{$("#mga").innerHTML='<button type="button" class="dng" id="mgy">Так, скасувати</button><button type="button" id="mgn">Залишити</button>';
$("#mgn").addEventListener("click",()=>paint(b));
$("#mgy").addEventListener("click",e=>{e.target.disabled=true;go(false)})})}
(async()=>{if(!t)return bad();const r=await api();if(!r.ok)return r.error=="not_found"?bad():(box.innerHTML='<div class="bcard"><h1>Не вдалося відкрити</h1><p>'+esc(EM[r.error]||"Щось пішло не так. Спробуйте ще раз.")+"</p></div>");paint(r.booking)})();
})();
