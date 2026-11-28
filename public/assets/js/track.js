/* Аналітика воронки: без cookie та IP. Ідентифікатор сесії живе лише у sessionStorage. Поважає Do Not Track. */
(()=>{
if(navigator.doNotTrack==="1"||window.doNotTrack==="1")return;
let sid;try{sid=sessionStorage.getItem("bsid");if(!sid){sid=Array.from(crypto.getRandomValues(new Uint8Array(12)),b=>b.toString(36).padStart(2,"0")).join("").slice(0,20);sessionStorage.setItem("bsid",sid)}}catch(e){return}
const send=(type,o={})=>{const body=JSON.stringify({sid,type,path:location.pathname.slice(0,100),slug:o.slug,meta:o.meta});try{if(navigator.sendBeacon)navigator.sendBeacon("/api/track",new Blob([body],{type:"application/json"}));else fetch("/api/track",{method:"POST",body,keepalive:true,headers:{"content-type":"application/json"}})}catch(e){}};
window.Track=send;send("pv");
let t0=document.visibilityState==="visible"?Date.now():0,acc=0;
const flush=()=>{if(t0){acc+=Date.now()-t0;t0=0}if(acc>1000){send("dur",{meta:{ms:acc}});acc=0}};
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="hidden")flush();else t0=Date.now()});addEventListener("pagehide",flush);
})();
