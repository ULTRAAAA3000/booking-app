(()=>{
const $=s=>document.querySelector(s),esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const TY={grazhda:"Ґражда",khata:"Хата",chalet:"Шале",koliba:"Колиба",cottage:"Котедж",estate:"Садиба",villa:"Вілла"};
const fmt=m=>(m/100).toLocaleString("uk-UA")+" ₴",L=12,P=new URLSearchParams(location.search);
const heart='<svg viewBox="0 0 24 24"><path d="M12 21s-8-5.5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.500-8 11-8 11z"/></svg>';
const cal='<svg class="ic" viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4M9.5 15l2 2 3.5-4"/></svg>';
const st={};["q","region","type","guests","min","max","in","out","amenities"].forEach(k=>st[k]=P.get(k)||"");st.sort=P.get("sort")||"recommended";
let offset=0,loaded=false,timer=0,seq=0,favs=new Set(),total=0,view="list",map=null,layer=null,mseq=0,shown=[];
const flt=$("#flt"),res=$("#res"),more=$("#more"),cnt=$("#cnt");
const today=new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Kyiv"});
function form(regions,types,ams){const keep=Object.assign({},st);
flt.innerHTML=`<label class="afi"><small>Пошук</small><input name="q" placeholder="Назва або село" value="${esc(st.q)}"></label>
<label class="afi"><small>Регіон</small><select name="region"><option value="">Усі</option>${regions.map(r=>`<option value="${esc(r.slug)}">${esc(r.name)}</option>`).join("")}</select></label>
<label class="afi"><small>Тип</small><select name="type"><option value="">Усі</option>${types.map(t=>`<option value="${esc(t)}">${esc(TY[t]||t)}</option>`).join("")}</select></label>
<label class="afi"><small>Гості</small><select name="guests"><option value="">Будь-яка</option>${[1,2,3,4,5,6,8,10].map(n=>`<option value="${n}">від ${n}</option>`).join("")}</select></label>
<label class="afi"><small>Заїзд</small><input type="date" name="in" min="${today}"></label><label class="afi"><small>Виїзд</small><input type="date" name="out" min="${today}"></label>
<label class="afi"><small>Ціна від, ₴</small><input type="number" name="min" min="0" step="100" placeholder="0"></label><label class="afi"><small>Ціна до, ₴</small><input type="number" name="max" min="0" step="100" placeholder="будь-яка"></label>
<label class="afi"><small>Сортування</small><select name="sort"><option value="recommended">Рекомендовані</option><option value="price_asc">Спершу дешевші</option><option value="price_desc">Спершу дорожчі</option><option value="rating">За рейтингом</option><option value="popular">Популярні</option></select></label>
${ams.length?`<div class="fam"><small>Зручності</small><div class="famc">${ams.map(a=>`<label><input type="checkbox" name="am" value="${esc(a.code)}"><span>${esc(a.name)}</span></label>`).join("")}</div></div>`:""}`;
Object.keys(keep).forEach(k=>{if(flt.elements[k])flt.elements[k].value=keep[k]});
(keep.amenities||"").split(",").forEach(c=>{const i=[...flt.querySelectorAll("input[name=am]")].find(x=>x.value==c);if(i)i.checked=true});
flt.addEventListener("input",e=>{const n=e.target.name;if(!n)return;if(n=="am"){st.amenities=[...flt.querySelectorAll("input[name=am]:checked")].map(i=>i.value).join(",");later();return}st[n]=e.target.value;if(n=="in"&&st.in){flt.elements.out.min=st.in;if(st.out&&st.out<=st.in){st.out="";flt.elements.out.value=""}}later()})}
const ftg=$("#ftg");ftg.onclick=()=>flt.classList.toggle("o");
function sync(){const n=["q","region","type","guests","min","max","in","out"].filter(k=>st[k]).length+(st.amenities?st.amenities.split(",").length:0);$("#fcn").textContent=n?"("+n+")":"";const q=new URLSearchParams();Object.entries(st).forEach(([k,v])=>{if(v&&!(k=="sort"&&v=="recommended"))q.set(k,v)});history.replaceState(null,"",location.pathname+(q.toString()?"?"+q:""))}
let interacted=false;const later=()=>{interacted=true;clearTimeout(timer);timer=setTimeout(()=>run(true),300)};
const card=(it,c)=>`<div class="cd" data-s="${esc(it.slug)}" style="--c:${c%4}"><div class="im" style="${it.cover?`background-image:url(${esc(it.cover)})`:""}"></div><div class="pr">${fmt(it.price_minor)}<em>/ніч</em></div><button class="hb${favs.has(it.slug)?" l":""}" type="button" aria-label="В обране">${heart}</button><button class="bi" type="button" aria-label="Забронювати">${cal}</button><div class="ci"><b>${esc(it.title)}</b><div>${esc(it.region)}<span class="kk">, Карпати · ${esc(TY[it.type]||it.type)}</span></div><div>${it.rating_count?`<span class="stars">★★★★★</span>${String(it.rating_avg).replace(".",",")}`:"Ще без відгуків"}<span class="kk"> · до ${it.max_guests} гост.</span></div></div></div>`;
async function run(reset){const my=++seq;if(reset){offset=0;sync();if(!loaded)res.innerHTML='<div class="sk"></div>'.repeat(8)}
const q=new URLSearchParams();Object.entries(st).forEach(([k,v])=>{if(v)q.set(k,v)});q.set("limit",L);q.set("offset",offset);
let j;try{const r=await fetch("/api/properties?"+q);if(!r.ok){const d=await r.json().catch(()=>({}));throw d.error||0}j=await r.json()}catch(e){if(my==seq){cnt.textContent="";res.innerHTML='<div class="emp"><p>'+(e=="migrations_pending"?"Сайт тимчасово оновлюється. Спробуйте за кілька хвилин.":"Не вдалося завантажити каталог. Оновіть сторінку або спробуйте за кілька хвилин.")+"</p></div>"}return}
if(my!=seq)return;if(!loaded){loaded=true;form(j.regions,j.types,j.amenities||[])}
total=j.total;if(reset&&window.Track&&(interacted||["q","region","type","guests","min","max","in","out","amenities"].some(k=>st[k])))Track("search",{meta:{q:st.q,region:st.region,type:st.type,guests:+st.guests||0,dates:st.in&&st.out?1:0,n:j.total}});cnt.textContent=total?`Знайдено: ${total}`:"";
const html=j.items.map((it,k)=>card(it,k)).join("");
shown=reset?j.items.slice():shown.concat(j.items);
if(reset)res.innerHTML=html||EMPTY;else res.insertAdjacentHTML("beforeend",html);
offset+=j.items.length;more.hidden=view=="map"||offset>=total;if(view=="map"&&reset)drawMap();requestAnimationFrame(()=>res.querySelectorAll(".cd:not(.v)").forEach(e=>e.classList.add("v")));
bindRst()}
const EMPTY='<div class="emp"><p>Нічого не знайдено. Спробуйте змінити фільтри.</p><button class="sa" id="rst">Скинути фільтри</button></div>';
function bindRst(){const rs=$("#rst");if(rs)rs.onclick=()=>{Object.keys(st).forEach(k=>st[k]=k=="sort"?"recommended":"");flt.querySelectorAll("input,select").forEach(e=>{if(e.type=="checkbox")e.checked=false;else e.value=e.name=="sort"?"recommended":""});run(true)}}
/* живе оновлення: на сигнал /api/live тихо перезавантажуємо вже показаний діапазон, оновлюємо списки фільтрів і підсвічуємо нові картки; прокрутка й фільтри не скидаються */
function syncOpts(j){const set=(name,items)=>{const s=flt.elements[name];if(!s)return;const sig=JSON.stringify(items);if(s.dataset.sig===sig)return;const cur=s.value;s.dataset.sig=sig;s.innerHTML='<option value="">Усі</option>'+items.map(([v,t])=>`<option value="${esc(v)}">${esc(t)}</option>`).join("");s.value=cur};
set("region",(j.regions||[]).map(r=>[r.slug,r.name]));set("type",(j.types||[]).map(t=>[t,TY[t]||t]));
const box=flt.querySelector(".famc");if(box){const sig=JSON.stringify(j.amenities||[]);if(box.dataset.sig!==sig){const on=new Set(st.amenities?st.amenities.split(","):[]);box.dataset.sig=sig;box.innerHTML=(j.amenities||[]).map(a=>`<label><input type="checkbox" name="am" value="${esc(a.code)}"${on.has(a.code)?" checked":""}><span>${esc(a.name)}</span></label>`).join("")}}}
async function refresh(){if(!loaded)return;const s0=seq,q=new URLSearchParams();Object.entries(st).forEach(([k,v])=>{if(v)q.set(k,v)});q.set("limit",Math.min(Math.max(offset,L),48));q.set("offset",0);
let j;try{const r=await fetch("/api/properties?"+q);if(!r.ok)return;j=await r.json()}catch(e){return}
if(seq!==s0)return;syncOpts(j);total=j.total;cnt.textContent=total?`Знайдено: ${total}`:"";
if(JSON.stringify(j.items)===JSON.stringify(shown)){more.hidden=view=="map"||offset>=total;return}
const old=new Set([...res.querySelectorAll(".cd")].map(c=>c.dataset.s));shown=j.items.slice();
res.innerHTML=j.items.map((it,k)=>card(it,k)).join("")||EMPTY;bindRst();
res.querySelectorAll(".cd").forEach(c=>{c.classList.add("v");if(old.size&&!old.has(c.dataset.s))c.classList.add("nw")});
offset=j.items.length;more.hidden=view=="map"||offset>=total;if(view=="map")drawMap(true)}
window.Live&&Live.on(ch=>{if(ch.catalog||(ch.avail&&st.in&&st.out))refresh()});
more.onclick=()=>run(false);
/* мапа: Leaflet із cdnjs і плитки OpenStreetMap підвантажуються лише при першому відкритті; маркери ставляться для осель із координатами */
const leaflet=()=>window.L?Promise.resolve():new Promise((ok,no)=>{const l=document.createElement("link");l.rel="stylesheet";l.href="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css";document.head.appendChild(l);const s=document.createElement("script");s.src="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js";s.onload=ok;s.onerror=no;document.head.appendChild(s)});
async function drawMap(keep){const my=++mseq,note=$("#mpn");note.textContent="Завантаження мапи…";
try{await leaflet()}catch(e){note.textContent="Не вдалося завантажити мапу. Спробуйте пізніше або користуйтесь списком.";return}
const q=new URLSearchParams();Object.entries(st).forEach(([k,v])=>{if(v)q.set(k,v)});q.set("limit",48);q.set("offset",0);
let j;try{const r=await fetch("/api/properties?"+q);if(!r.ok)throw 0;j=await r.json()}catch(e){note.textContent="Не вдалося завантажити оселі для мапи.";return}
if(my!=mseq||view!="map")return;
if(!map){map=L.map("mpm",{scrollWheelZoom:false}).setView([48.6,24.5],8);L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:18,attribution:"© OpenStreetMap"}).addTo(map);layer=L.layerGroup().addTo(map);if(L.Browser.mobile){map.dragging.disable();const c=map.getContainer(); /* один палець гортає сторінку, два рухають мапу */
c.addEventListener("touchstart",e=>{if(e.touches.length>1)map.dragging.enable()},{passive:true});c.addEventListener("touchend",e=>{if(e.touches.length<2)map.dragging.disable()},{passive:true});$("#mpn").dataset.hint=" Рухайте мапу двома пальцями."}}
map.invalidateSize();layer.clearLayers();
const pts=j.items.filter(i=>i.lat!=null&&i.lng!=null);
pts.forEach(i=>L.marker([i.lat,i.lng],{icon:L.divIcon({className:"mkw",html:'<div class="mk">'+esc(Math.round(i.price_minor/100).toLocaleString("uk-UA"))+" ₴</div>",iconSize:[0,0]})}).addTo(layer)
.bindPopup("<b>"+esc(i.title)+"</b><br>"+esc(i.region)+" · "+fmt(i.price_minor)+'/ніч<br><a href="index.html#stay='+encodeURIComponent(i.slug)+'">Відкрити оселю</a>'));
if(pts.length&&!keep)map.fitBounds(L.latLngBounds(pts.map(i=>[i.lat,i.lng])),{padding:[40,40],maxZoom:12});
note.textContent=(!j.items.length?"Нічого не знайдено. Змініть фільтри.":pts.length?"На мапі: "+pts.length+" з "+j.items.length+(pts.length<j.items.length?" (для решти координати не вказані)":""):"Для знайдених осель ще не вказано координати, перегляньте їх у списку.")+(pts.length&&note.dataset.hint||"")}
$("#vw").onclick=e=>{const b=e.target.closest("button");if(!b||b.dataset.v==view)return;view=b.dataset.v;$("#vw").querySelectorAll("button").forEach(x=>x.classList.toggle("on",x==b));const m=view=="map";$("#mp").hidden=!m;res.hidden=m;more.hidden=m||offset>=total;if(m)drawMap()};
res.addEventListener("click",async e=>{const c=e.target.closest(".cd");if(!c)return;const s=c.dataset.s;
if(e.target.closest(".bi")){const q=new URLSearchParams({house:s});if(st.in&&st.out){q.set("in",st.in);q.set("out",st.out)}q.set("guests",st.guests||2);location.href="book.html?"+q;return}
const hb=e.target.closest(".hb");if(hb){if(!Auth.get()){Auth.open("in");return}const on=!favs.has(s);hb.classList.toggle("l",on);try{const r=await fetch("/api/favorites",{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},body:JSON.stringify({slug:s,on})});if(!r.ok)throw 0;on?favs.add(s):favs.delete(s)}catch(x){hb.classList.toggle("l",!on)}return}
location.href="index.html#stay="+s});
Auth.on(async u=>{favs.clear();if(u){try{const r=await fetch("/api/favorites",{credentials:"same-origin"});if(r.ok)(await r.json()).favorites.forEach(f=>favs.add(f.slug))}catch(e){}}res.querySelectorAll(".cd").forEach(c=>{const h=c.querySelector(".hb");if(h)h.classList.toggle("l",favs.has(c.dataset.s))})});
run(true);
})();
