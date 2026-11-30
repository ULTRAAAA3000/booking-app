/* Посилання з листа: вхід без пароля або новий пароль. Саме посилання лише відкриває цю сторінку, а дію виконує кнопка (POST), тому поштові сканери не можуть його спалити. */
(()=>{
const $=s=>document.querySelector(s),box=$("#lk"),t=new URLSearchParams(location.search).get("t")||"";
const EM={link_invalid:"Посилання недійсне або застаріло",invalid_password:"Пароль має містити від 8 символів",too_many_requests:"Забагато спроб. Зачекайте кілька хвилин",server_misconfigured:"Сервер ще не налаштований (база або SESSION_SECRET)",server_error:"Помилка на сервері. Спробуйте пізніше",forbidden:"Запит заборонено. Оновіть сторінку й спробуйте ще раз",network:"Сервер недоступний. Спробуйте пізніше"};
const api=async(body)=>{try{const r=await fetch("/api/auth/link/use"+(body?"":"?t="+encodeURIComponent(t)),{method:body?"POST":"GET",credentials:"same-origin",headers:{"content-type":"application/json"},body:body?JSON.stringify(body):undefined});const d=await r.json().catch(()=>({}));return{ok:r.ok,status:r.status,...d}}catch(e){return{ok:false,error:"network"}}};
const card=h=>{box.innerHTML='<div class="bcard">'+h+"</div>"};
const bad=()=>{card('<h1>Посилання недійсне</h1><p>Воно діє обмежений час і спрацьовує лише один раз. Запросіть нове: на пошту прийде свіже посилання.</p><button class="apb" id="lkn" type="button">Запросити нове</button>');
$("#lkn").addEventListener("click",()=>window.Auth&&Auth.open("reset"))};
async function init(){
if(!t)return bad();
const r=await api();if(!r.ok)return r.error=="link_invalid"?bad():card('<h1>Не вдалося відкрити</h1><p>'+(EM[r.error]||"Щось пішло не так. Спробуйте ще раз.")+"</p>");
if(r.purpose=="reset"){
card('<h1>Новий пароль</h1><p>Придумайте новий пароль від 8 символів. Після зміни ми завершимо вхід на інших пристроях.</p><form id="lkf"><label class="afi"><input type="password" name="p1" placeholder="Новий пароль (від 8 символів)" autocomplete="new-password"></label><label class="afi"><input type="password" name="p2" placeholder="Повторіть пароль" autocomplete="new-password"></label><div class="aer"></div><button class="apb">Зберегти пароль</button></form>');
$("#lkf").addEventListener("submit",async e=>{e.preventDefault();const f=e.target,er=f.querySelector(".aer"),btn=f.querySelector(".apb"),p=f.p1.value;
if(p.length<8){er.textContent=EM.invalid_password;return}
if(p!=f.p2.value){er.textContent="Паролі не збігаються";return}
btn.disabled=true;er.textContent="";const x=await api({token:t,password:p});
if(!x.ok){btn.disabled=false;if(x.error=="link_invalid")return bad();er.textContent=EM[x.error]||"Щось пішло не так. Спробуйте ще раз. ("+(x.error||x.status||"?")+")";return}
location.replace("account.html")})}
else{
card('<h1>Вхід у BookingApp</h1><p>Натисніть кнопку, щоб увійти без пароля.</p><div class="aer"></div><button class="apb" id="lkg" type="button">Увійти</button>');
$("#lkg").addEventListener("click",async e=>{const btn=e.target,er=$(".aer");btn.disabled=true;er.textContent="";const x=await api({token:t});
if(!x.ok){if(x.error=="link_invalid")return bad();btn.disabled=false;er.textContent=EM[x.error]||"Щось пішло не так. Спробуйте ще раз. ("+(x.error||x.status||"?")+")";return}
location.replace("account.html")})}
}
init();
})();
