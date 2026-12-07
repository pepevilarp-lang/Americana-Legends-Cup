/* =====================================================================
   AGENDA INTELIGENTE · pantalla
   1) Tres preguntas (días, franjas, excepciones) → avail/<jugador>
   2) El motor (agenda-core.js) cruza las dos agendas y propone huecos
   3) Cada jugador marca «me va bien»; cuando coinciden, la fecha se fija sola
      (Store.setMatch → aviso automático a los dos) → plans/<partido>
   Si las reglas de Firestore aún no permiten estas colecciones, la app sigue
   funcionando igual y la agenda simplemente no aparece.
   ===================================================================== */
"use strict";
(function(){
const AC=window.AgendaCore; if(!AC) return;
const FR=AC.FRANJAS;
const WEEK=[1,2,3,4,5,6,0];                          // lunes primero
const LETTER={1:"L",2:"M",3:"X",4:"J",5:"V",6:"S",0:"D"};

const Agenda={ avail:{}, plans:{}, blocked:false, ready:false, unsubs:[] };
window.Agenda=Agenda;

/* ---------- Datos ---------- */
function loadLocal(){ try{ Agenda.avail=JSON.parse(localStorage.getItem("am_avail")||"{}"); Agenda.plans=JSON.parse(localStorage.getItem("am_plans")||"{}"); }catch(e){} }
function saveLocal(){ try{ localStorage.setItem("am_avail",JSON.stringify(Agenda.avail)); localStorage.setItem("am_plans",JSON.stringify(Agenda.plans)); }catch(e){} }
function start(){
  if(Agenda.ready) return;
  if(Store.local||!Store.db){ loadLocal(); Agenda.ready=true; Store.bump(); return; }
  if(!Store.listening) return;
  Agenda.ready=true;
  const on=(col,target)=>Store.db.collection(col).onSnapshot(snap=>{
    snap.docChanges().forEach(c=>{ if(c.type==="removed") delete Agenda[target][c.doc.id]; else Agenda[target][c.doc.id]=c.doc.data(); });
    Agenda.blocked=false; afterSync(); Store.bump();
  }, err=>{ console.warn("Agenda:",err&&err.code); Agenda.blocked=true; Store.bump(); });   // sin reglas publicadas: se oculta, no bloquea la app
  Agenda.unsubs=[on("avail","avail"),on("plans","plans")];
}
setInterval(start,700);

async function saveAvail(av){
  const me=myId(); if(!me) return false;
  av=av.hours?AC.encode(av.hours,av.marks):{days:av.days,wk:av.wk,we:av.we,marks:av.marks||{},at:Date.now()};
  Agenda.avail[me]=av;
  if(!Store.db){ saveLocal(); Store.bump(); return true; }
  try{ await Store.db.collection("avail").doc(me).set(av); Store.bump(); return true; }
  catch(e){ console.warn(e); toast("No se pudo guardar tu agenda"); return false; }
}
async function savePicks(mid,list){
  const me=myId(); if(!me) return false;
  const p=Agenda.plans[mid]||{picks:{}}; p.picks={...(p.picks||{}),[me]:list}; p.at=Date.now(); Agenda.plans[mid]=p;
  if(!Store.db){ saveLocal(); Store.bump(); return true; }
  try{ await Store.db.collection("plans").doc(mid).set({picks:{[me]:list},at:Date.now()},{merge:true}); return true; }
  catch(e){ console.warn(e); toast("No se pudo guardar"); return false; }
}

/* ---------- Ayudas ---------- */
const myId=()=>{ const id=Store.myPlayer||S.me; return P[id]?id:null; };
const nowHour=()=>{ const d=new Date(); return d.getHours()+d.getMinutes()/60; };
const filled=id=>AC.filled(Agenda.avail[id]);
const allMatches=()=>FIXTURE.map(f=>getMatch(f.id));
function busyMap(exceptId){
  const b={}; allMatches().forEach(m=>{ if(m.id===exceptId||!m.date) return; [m.a,m.b].forEach(p=>{ (b[p]=b[p]||[]).push(m.date); }); }); return b;
}
function histMap(){ const d=allMatches().filter(x=>x.date&&x.time&&x.status!=="wo"), h={}; PLAYERS.forEach(p=>h[p.id]=AC.history(d,p.id)); return h; }
function windowOf(m){ const f=FX[m.id]; if(!f) return null; const [s,e]=JORNADAS[f.j-1]; return {start:s,end:e,j:f.j}; }
function plannerData(m){
  const w=windowOf(m); if(!w) return null;
  const r=AC.suggest({a:m.a,b:m.b,avA:Agenda.avail[m.a],avB:Agenda.avail[m.b],today:today(),nowHour:nowHour(),
    winStart:w.start,winEnd:w.end,busy:busyMap(m.id),prefTime:AC.prefTimes(allMatches().filter(x=>x.time),m.a,m.b),hist:histMap(),useHistory:true,max:4});
  return {w,r};
}
/* Partidos sin fecha que ya se pueden jugar (jornada en curso o aplazados) */
function toPlan(pid){
  const t=today();
  return FIXTURE.filter(f=>(f.a===pid||f.b===pid)&&JORNADAS[f.j-1][0]<=t).map(f=>getMatch(f.id))
    .filter(m=>!result(m)&&m.status!=="live"&&!m.date).sort((x,y)=>x.j-y.j);
}
const picksOf=(mid,pid)=>((Agenda.plans[mid]&&Agenda.plans[mid].picks&&Agenda.plans[mid].picks[pid])||[]).filter(k=>k.split("|")[0]>=today());

/* ---------- Cierre automático cuando coinciden ---------- */
const closing={};
function afterSync(){
  const me=myId(); if(!me) return;
  toPlan(me).forEach(m=>{ const k=AC.agreed(Agenda.plans[m.id],m.a,m.b,today()); if(k) closeMatch(m.id,k); });
}
async function closeMatch(mid,key){
  if(closing[mid]) return; const m=getMatch(mid); if(m.date||result(m)) return;
  closing[mid]=true;
  const [date,time]=key.split("|"); const base={...(Store.matches[mid]||{})};
  const ok=await Store.setMatch(mid,{...base,date,time});
  if(ok){ toast(`✅ Partido cerrado: ${AC.label(key)}`); celebrate(); }
  setTimeout(()=>{ delete closing[mid]; },4000);
}
function celebrate(){
  const c=document.createElement("div"); c.className="ag-confetti"; c.innerHTML=Array.from({length:28},(_,i)=>`<i style="--x:${Math.random()*100}vw;--d:${(Math.random()*.6).toFixed(2)}s;--r:${Math.round(Math.random()*720-360)}deg;--c:${["#E3FF3B","#3E86E8","#fff","#14A06A","#F3C64E"][i%5]}"></i>`).join("");
  document.body.appendChild(c); setTimeout(()=>c.remove(),2600);
}

/* ---------- Avisos al rival ---------- */
const pushT={};
function notifyRival(mid,me){
  clearTimeout(pushT[mid]);
  pushT[mid]=setTimeout(()=>{
    const m=getMatch(mid), riv=m.a===me?m.b:m.a, list=picksOf(mid,me); if(!list.length||typeof Push==="undefined") return;
    if(AC.agreed(Agenda.plans[mid],m.a,m.b,today())) return;   // ya cerrado: avisa el cambio de fecha
    const first=AC.label(list.slice().sort()[0]);
    Push.notify({title:`📅 ${nm(me)} propone fecha`,body:`Para vuestro partido de la J${m.j}: ${first}${list.length>1?` (y ${list.length-1} más)`:""}. Toca para responder.`,url:`./#agenda-${mid}`,tag:"plan-"+mid},{only:[riv]});
  },5000);
}
function askRival(mid){
  const me=myId(), m=getMatch(mid), riv=m.a===me?m.b:m.a, k="am_agask_"+mid+"_"+today();
  if(localStorage.getItem(k)){ toast(`Ya se lo has pedido hoy a ${nm(riv)}`); return; }
  localStorage.setItem(k,"1");
  if(typeof Push!=="undefined") Push.notify({title:`🗓️ ${nm(me)} quiere cuadrar vuestro partido`,body:"Rellena tu agenda (3 preguntas, 30 segundos) y la app os busca hueco.",url:"./#agenda",tag:"ag-ask-"+mid},{only:[riv]});
  toast(`Aviso enviado a ${nm(riv)}`);
}

/* ---------- Planificador (tarjeta de un partido) ---------- */
function slotBtn(mid,key,{mine,riv,rivName,note,cls=""}){
  const [d,t]=key.split("|");
  return `<button class="ag-slot ${mine?"on":""} ${riv?"riv":""} ${cls}" data-ag-pick="${mid}" data-key="${esc(key)}" aria-pressed="${mine?"true":"false"}">
    <span class="ag-d">${esc(AC.fmtDay(d))}</span><span class="ag-t">${esc(t)}</span>
    <span class="ag-who">${mine?"✓ Tú":""}${mine&&riv?" · ":""}${riv?"✓ "+esc(rivName):""}${!mine&&!riv&&note?esc(note):""}</span></button>`;
}
function planner(m,{compact}={}){
  const me=myId(), isPlayer=me&&(m.a===me||m.b===me), riv=isPlayer?(m.a===me?m.b:m.a):null;
  const pd=plannerData(m); if(!pd) return "";
  const {w,r}=pd, mine=isPlayer?picksOf(m.id,me):[], rivPicks=riv?picksOf(m.id,riv):[];
  const daysLeft=AC.diff(today(),w.end);
  const head=`<div class="ag-head">${av(m.a,"sm")}<b>${esc(nm(m.a))}</b><span>vs</span><b>${esc(nm(m.b))}</b>${av(m.b,"sm")}
    <em class="${r.late?"late":daysLeft<=2?"warn":""}">${r.late?"⚠️ Aplazado":daysLeft===0?"⏳ Último día":`Sin fecha · quedan ${daysLeft} día${daysLeft===1?"":"s"}`} · J${w.j}</em></div>`;
  let body="";
  if(isPlayer&&!filled(me)){
    body=`<p class="ag-msg">Contesta 3 preguntas y la app te busca hueco con ${esc(nm(riv))}.</p><button class="btn ball ag-cta" data-ag-wizard>🗓️ Montar mi agenda (30 s)</button><div class="ag-actions"><button class="btn wa sm" data-x="wa" data-id="${m.id}" data-k="${AC.diff(today(),w.end)<0?"late":"nodate"}">💬 WhatsApp</button></div>`;
  } else {
    const rivName=riv?nm(riv):"";
    const keys=new Set(), chips=[];
    const push=(key,o)=>{ if(keys.has(key)) return; keys.add(key); chips.push(slotBtn(m.id,key,{mine:mine.includes(key),riv:rivPicks.includes(key),rivName,...o})); };
    let msg="";
    if(r.status==="ok"){ msg=isPlayer?`<b>Os va bien a los dos</b>. Marca los que te encajen: en cuanto coincidáis, el partido queda cerrado.`:`Huecos que les van bien a los dos:`; r.slots.forEach(s=>push(s.key,{cls:s.outside?"out":""})); }
    else if(r.status==="needsAvail"){ const who=r.missing.filter(p=>p!==me); msg=`${who.map(p=>esc(nm(p))).join(" y ")} aún no ${who.length>1?"han":"ha"} rellenado su agenda.${r.pending.length&&isPlayer?" Te van bien:":""}`; r.pending.forEach(s=>push(s.key,{note:`falta ${nm(s.waiting)}`})); }
    else { msg=`<b>No coincidís</b> ${r.late?"en las próximas dos semanas":"en lo que queda de jornada"}. Lo más cerca:`; r.near.forEach(s=>push(s.key,{note:`${nm(s.cant)} no suele poder`,cls:"near"})); }
    rivPicks.forEach(k=>push(k,{}));            // lo que ha propuesto el rival, aunque no salga en la lista
    mine.forEach(k=>push(k,{}));
    const outside=r.slots.some(s=>s.outside)?`<p class="ag-note">⚠️ Fuera del plazo de la jornada: contará como aplazado.</p>`:"";
    body=`<p class="ag-msg">${msg}</p><div class="ag-slots">${chips.join("")||`<p class="ag-note">Sin propuestas todavía.</p>`}</div>${outside}`;
    if(isPlayer) body+=`<div class="ag-actions"><button class="btn ghost sm" data-ag-custom="${m.id}">＋ Otra fecha</button><button class="btn wa sm" data-x="wa" data-id="${m.id}" data-k="${r.late?"late":"nodate"}">💬 WhatsApp</button>${r.missing.includes(riv)?`<button class="btn ghost sm" data-ag-ask="${m.id}">🔔 Pedírselo a ${esc(rivName)}</button>`:""}<button class="btn ghost sm" data-ag-wizard>Mi agenda</button></div>
      <div class="ag-customf hidden" id="agc-${m.id}"><input type="date" min="${today()}" aria-label="Día"><input type="time" value="${AC.FK[r.slots[0]?r.slots[0].f:"n"].def}" aria-label="Hora"><button class="btn ball sm" data-ag-addc="${m.id}">Proponer</button></div>`;
  }
  return `<div class="ag-card${compact?" compact":""}" id="ag-${m.id}">${compact?"":head}${body}</div>`;
}

/* «Avisos» + «Partidos por cuadrar», juntos en una sola sección de Hoy:
   1) tus partidos de hoy/mañana  2) tus partidos sin fecha o aplazados, con la agenda  3) avisos del resto */
const xAlertsPrev=window.xAlerts;
function alertRow(a){
  return `<div class="xt-al k-${a.k} ${a.mine?"mine":""}">
    <div class="xt-al-top"><span class="xt-av">${av(a.m.a,"sm")}${av(a.m.b,"sm")}</span><div><b>${nm(a.m.a)} – ${nm(a.m.b)}</b><div class="xt-kind">${XT.alertText(a)} · ${XT.jLabel(a.m)}${a.mine?" · TU PARTIDO":""}</div></div></div>
    <div class="xt-al-btns"><button class="btn ghost" data-open-match="${a.m.id}">Ver partido</button><button class="btn wa" data-x="wa" data-id="${a.m.id}" data-k="${a.k}">💬 WhatsApp</button></div></div>`;
}
/* =====================================================================
   INICIO · «Tus partidos»: la IA pone la fecha de cada partido y tú solo la confirmas o la cambias
   ===================================================================== */
const MP={open:null, custom:null};
/* Plan de la IA para TODOS los partidos sin fecha, de uno en uno (como el aviso de las 8:00):
   cada fecha que propone o que alguien acepta ocupa ese día a los dos, así nunca propone dos partidos a la vez */
let IAP={sig:"",plan:{}};
function iaPlan(){
  const t=today(), all=allMatches();
  const sig=t+"|"+all.map(m=>m.id+(m.date||"")+(m.time||"")+(m.status||"")).join(",")+"|"+JSON.stringify(Agenda.avail).length;
  if(IAP.sig===sig) return IAP.plan;
  const old=AC.addDays(t,-3), busy={}, plan={};
  all.forEach(m=>{ if(m.date&&!(m.date<old&&!result(m))) [m.a,m.b].forEach(p=>(busy[p]=busy[p]||[]).push(m.date)); });
  const dated=all.filter(x=>x.date&&x.time&&x.status!=="wo"), hist=histMap();
  all.filter(m=>!result(m)&&m.status!=="wo"&&m.status!=="live"&&(!m.date||m.date<old)&&FX[m.id]).sort((x,y)=>x.j-y.j).forEach(m=>{
    const w=windowOf(m); if(!w||w.start>t) return;
    let s=null;
    try{ s=AC.autoPick({a:m.a,b:m.b,avA:Agenda.avail[m.a],avB:Agenda.avail[m.b],today:t,nowHour:nowHour(),winStart:w.start,winEnd:w.end,busy,prefTime:AC.prefTimes(dated,m.a,m.b),hist}); }catch(_){}
    if(!s) return;
    plan[m.id]=s; [m.a,m.b].forEach(p=>(busy[p]=busy[p]||[]).push(s.date));
  });
  IAP={sig,plan}; return plan;
}
const iaPick=m=>iaPlan()[m.id]||null;
function alts(m){   // otras fechas que os van bien (para cambiar)
  const pd=plannerData(m); if(!pd) return [];
  const plan=iaPlan(), taken=new Set(Object.entries(plan).filter(([id,x])=>id!==m.id&&[FX[id].a,FX[id].b].some(p=>p===m.a||p===m.b)).map(([,x])=>x.date));
  const r=pd.r; return [...r.slots,...r.pending].filter(s=>!(m.date&&s.date===m.date)&&!taken.has(s.date)).sort((x,y)=>x.date.localeCompare(y.date)).slice(0,4);
}
const relDay=d=>{ const n=AC.diff(today(),d); return n===0?"Hoy":n===1?"Mañana":n===-1?"Ayer":n<0?`Hace ${-n} días`:`En ${n} días`; };
function mpCard(m,me,hero){
  const t=today(), riv=m.a===me?m.b:m.a, r=result(m), live=m.status==="live", w=windowOf(m), late=w&&w.end<t;
  const stale=m.date&&m.date<AC.addDays(t,-3);                     // fecha pasada hace días sin resultado: la IA busca otra
  const ia=!m.date||stale?iaPick(m):null;
  let chip, when, main="";
  if(live){ chip=`<span class="mp-chip live"><i></i>Jugando ahora</span>`; when=`<div class="mp-when"><b>En juego</b></div>`; main=`<button class="btn ball" data-open-match="${m.id}">Llevar el marcador</button>`; }
  else if(m.date&&m.date<=t&&m.date>=AC.addDays(t,-3)){ chip=`<span class="mp-chip">${relDay(m.date)}</span>`; when=`<div class="mp-when"><b>${esc(AC.fmtDay(m.date))}</b>${m.time?`<span>${esc(m.time)}</span>`:""}</div>`; main=`<button class="btn ball" data-open-match="${m.id}">Meter el resultado</button>`; }
  else if(m.date&&m.date>t){ chip=m.auto?`<span class="mp-chip ia">✦ Fijado por la IA</span>`:`<span class="mp-chip ok">✓ Acordado</span>`;
    when=`<div class="mp-when"><b>${esc(AC.fmtDay(m.date))}</b>${m.time?`<span>${esc(m.time)}</span>`:""}<small>${relDay(m.date)}${m.court?" · "+esc(m.court):""}</small></div>`;
    main=`<button class="btn ball" data-x="ical" data-id="${m.id}">📅 A mi calendario</button>`; }
  else if(ia){ chip=`<span class="mp-chip ia">✦ La IA propone</span>`;
    when=`<div class="mp-when"><b>${esc(AC.fmtDay(ia.date))}</b><span>${esc(ia.time)}</span><small>${ia.blind?"Hora típica: rellenad la agenda y la IA afina":ia.byHistory?"Es cuando soléis jugar":ia.byAgendaOf?(ia.byAgendaOf===me?`Según tu agenda · falta la de ${nm(riv)}`:`Según la agenda de ${nm(riv)}`):"Os va bien a los dos"}</small></div>`;
    main=`<button class="btn ball" data-mp-set="${m.id}" data-key="${esc(ia.date+"|"+ia.time)}">✓ Me va bien</button>`; }
  else { chip=`<span class="mp-chip warn">Buscando hueco</span>`; when=`<div class="mp-when"><b>Sin hueco común</b><small>${filled(me)?`Falta la agenda de ${nm(riv)}`:"Rellena tu agenda y la IA lo fija"}</small></div>`;
    main=filled(me)?`<button class="btn ball" data-ag-ask="${m.id}">🔔 Pedírselo a ${nm(riv)}</button>`:`<button class="btn ball" data-ag-wizard>Mi agenda</button>`; }
  const open=MP.open===m.id, al=open?alts(m):[];
  const change=open?`<div class="mp-change">
      ${al.length?`<small>Otras fechas que os van bien</small><div class="mp-alts">${al.map(s=>`<button data-mp-set="${m.id}" data-key="${esc(s.key)}"><b>${esc(AC.fmtDay(s.date))}</b><span>${esc(s.time)}</span>${s.waiting?`<em>falta ${nm(s.waiting)}</em>`:""}</button>`).join("")}</div>`:`<small>La IA no ve otro hueco común: elige tú el día o habladlo.</small>`}
      <div class="mp-opts">
        <button data-mp-custom="${m.id}">🗓️ Elegir día y hora</button>
        <button class="wa" data-x="wa" data-id="${m.id}" data-k="${m.date?"today":"nodate"}">💬 Escribir por WhatsApp</button>
        ${m.date?`<button class="no" data-ag-unfix="${m.id}">✕ No podemos, que la IA lo mueva</button>`:""}
      </div>
      ${MP.custom===m.id?`<div class="mp-custom"><input type="date" min="${t}" value="${m.date||(ia&&ia.date)||""}" aria-label="Día"><input type="time" step="900" value="${m.time||(ia&&ia.time)||"19:30"}" aria-label="Hora"><button class="btn ball" data-mp-save="${m.id}">Guardar</button></div>`:""}
    </div>`:"";
  return `<article class="mp ${hero?"mp-hero":""} ${open?"mp-open":""} ${late?"mp-late":""}" style="--ca:${col(me)};--cb:${col(riv)}">
    <header class="mp-top">${chip}<span class="mp-j">${late?`Aplazado · J${m.j}`:`Jornada ${m.j}`}</span></header>
    <div class="mp-body">
      <div class="mp-vs"><span class="mp-face"><img src="${IMG(me)}" alt=""></span><span class="mp-face r"><img src="${IMG(riv)}" alt=""></span></div>
      <div class="mp-info"><small>Contra</small><strong>${esc(P[riv].first)}</strong>${when}</div>
    </div>
    <div class="mp-actions">${main}${live||(m.date&&m.date<=t&&!stale)?"":`<button class="btn ghost mp-tg ${open?"on":""}" data-mp-open="${m.id}">${open?"Cerrar":"⇄ Cambiar"}</button>`}<button class="btn ghost mp-eye" data-open-match="${m.id}" aria-label="Ver enfrentamiento">⚔️ Enfrentamiento</button></div>
    ${change}
  </article>`;
}
window.nextCard=function(){
  const me=myId(); if(!me||!P[me]) return "";
  const t=today();
  const uniq=FIXTURE.map(f=>getMatch(f.id)).filter(m=>(m.a===me||m.b===me)&&!result(m)&&m.status!=="wo"&&(JORNADAS[m.j-1][0]<=t||(m.date&&m.date>=t)));
  const old=AC.addDays(t,-3), rank=m=>m.status==="live"?"0":m.date&&m.date<=t&&m.date>=old?"1"+m.date:m.date&&m.date>t?"2"+m.date+(m.time||""):"3"+String(m.j).padStart(2,"0");
  uniq.sort((x,y)=>rank(x).localeCompare(rank(y)));
  const intro=!filled(me)?`<div class="mp-agenda"><div><b>Rellena tu agenda</b><span>La IA fija tus partidos con ella. 1 minuto.</span></div><button class="btn ball" data-ag-wizard>Empezar</button></div>`:"";
  if(!uniq.length) return `<section class="mps"><div class="mps-head"><h2>Tus partidos</h2></div>${intro}<div class="mp calm"><p>Todo al día. Cuando empiece tu próxima jornada, la IA te pondrá fecha y te avisará.</p></div></section>`;
  return `<section class="mps" aria-label="Tus partidos"><div class="mps-head"><h2>Tus partidos</h2><span>${uniq.length} pendiente${uniq.length>1?"s":""}</span></div>${intro}
    <div class="mps-list">${uniq.map((m,i)=>mpCard(m,me,i===0)).join("")}</div></section>`;
};
/* Pendientes del resto de la liga: lista compacta, la IA ya tiene la fecha o la está buscando */
window.xAlerts=function(){
  const me=myId(), t=today(), X=window.XT;
  const others=FIXTURE.map(f=>getMatch(f.id)).filter(m=>m.a!==me&&m.b!==me&&!result(m)&&m.status!=="wo"&&m.status!=="live"&&JORNADAS[m.j-1][1]<t);
  const tail=X&&X.recentLog?X.recentLog():"";
  if(!others.length) return tail;
  others.sort((x,y)=>x.j-y.j);
  return `<section class="lg-pend"><div class="mps-head"><h2>Aplazados de la liga</h2><span>${others.length}</span></div>
    <div class="lg-list">${others.map(m=>{ const stale=m.date&&m.date<AC.addDays(t,-3); if(stale) m={...m,date:"",time:""}; const ia=!m.date&&Agenda.ready?iaPick(m):null;
      return `<button class="lg-row" data-open-match="${m.id}"><span class="tl-vs"><img src="${IMG(m.a)}" alt="" style="--c:${col(m.a)}"><img src="${IMG(m.b)}" alt="" style="--c:${col(m.b)}"></span>
        <span class="lg-n"><b>${nm(m.a)} <small>vs</small> ${nm(m.b)}</b><small>Jornada ${m.j}</small></span>
        <span class="lg-d">${m.date?`<b>${esc(AC.fmtDay(m.date))}</b><small>${esc(m.time||"")}${m.auto?" · ✦ IA":""}</small>`:ia?`<b>${esc(AC.fmtDay(ia.date))}</b><small>${esc(ia.time)} · ✦ propuesta</small>`:`<b>Sin hueco</b><small>falta agenda</small>`}</span></button>`; }).join("")}</div></section>`+tail;
};
document.addEventListener("click",async e=>{
  const o=e.target.closest("[data-mp-open]"); if(o){ MP.open=MP.open===o.dataset.mpOpen?null:o.dataset.mpOpen; MP.custom=null; Store.bump(); return; }
  const c=e.target.closest("[data-mp-custom]"); if(c){ MP.custom=MP.custom===c.dataset.mpCustom?null:c.dataset.mpCustom; Store.bump(); return; }
  const st=e.target.closest("[data-mp-set],[data-mp-save]");
  if(st){
    const mid=st.dataset.mpSet||st.dataset.mpSave, me=myId(), m=getMatch(mid); if(!me||(m.a!==me&&m.b!==me)){ toast("Solo pueden cambiarla los dos jugadores"); return; }
    let date,time;
    if(st.dataset.mpSave){ const box=st.closest(".mp-custom"); date=box.querySelector('input[type=date]').value; time=box.querySelector('input[type=time]').value; if(!date||!time){ toast("Elige día y hora"); return; } }
    else [date,time]=st.dataset.key.split("|");
    const iaKey=!m.date?(iaPick(m)||{}):{}, byIa=iaKey.date===date&&iaKey.time===time;
    const ok=await Store.setMatch(mid,{...(Store.matches[mid]||{}),date,time,auto:byIa});
    if(ok){ toast(`✅ ${AC.label(date+"|"+time)}. Avisamos a ${nm(m.a===me?m.b:m.a)}`); MP.open=null; MP.custom=null; celebrate(); Store.bump(); }
  }
});

window.agendaBadge=function(){ const me=myId(); return me?toPlan(me).length:0; };

/* Dentro de la ficha del partido */
const openMatchPrev=window.openMatch;
window.openMatch=function(id){
  openMatchPrev(id);
  const m=getMatch(id), me=myId();
  if(m&&m.date&&!result(m)&&m.status!=="live"&&me&&(m.a===me||m.b===me)&&FX[id]){
    const sb=document.querySelector("#modal .sheet-body"); if(sb) sb.insertAdjacentHTML("afterbegin",`<div class="nx-fixed">${m.auto?"📅 Fecha fijada por la IA con vuestras agendas. ":""}<button class="nx-un" data-ag-unfix="${id}">No podemos, moverlo</button></div>`);
    return; }
  if(!Agenda.ready||Agenda.blocked||!m||!m.a||!m.b||m.date||result(m)||m.status==="live"||!FX[id]) return;
  const h3=[...document.querySelectorAll("#modal .sheet-body h3")].find(x=>/Gestionar partido/.test(x.textContent));
  const html=`<h3 style="margin-top:16px">🗓️ Agenda inteligente</h3>${planner(m,{compact:true})}`;
  if(h3) h3.insertAdjacentHTML("beforebegin",html); else { const sb=document.querySelector("#modal .sheet-body"); if(sb) sb.insertAdjacentHTML("beforeend",html); }
};
function refreshModal(){ if(S.modal&&document.getElementById("modal").innerHTML) S.modal(); }

/* ---------- Asistente de 3 preguntas ---------- */
let WZ=null;
function openWizard(forced){
  const me=myId(); if(!me){ toast("Primero elige quién eres"); return; }
  if(document.getElementById("agw")) return;
  const cur=Agenda.avail[me]||{};
  const h0=AC.toHours(cur), hours={}; Object.entries(h0).forEach(([d,r])=>{ if(Array.isArray(r)) hours[d]=[...r]; });
  WZ={step:0,forced:!!forced,hours,last:["19:30","23:00"],marks:{...(cur.marks||{})}};
  const el=document.createElement("div"); el.id="agw"; el.setAttribute("role","dialog"); el.setAttribute("aria-modal","true"); el.setAttribute("aria-label","Tu agenda");
  document.body.appendChild(el); document.body.classList.add("agw-on"); drawWizard();
}
function closeWizard(){ const el=document.getElementById("agw"); if(el) el.remove(); document.body.classList.remove("agw-on"); WZ=null; }
const TIMES=[]; for(let m=7*60;m<=23*60+30;m+=30) TIMES.push(`${String(Math.floor(m/60)).padStart(2,"0")}:${String(m%60).padStart(2,"0")}`);
const wzWeek=()=>[1,2,3,4,5].filter(d=>{ const r=WZ.hours[d]; return r&&AC.hhmm(r[1])-AC.hhmm(r[0])>=AC.MATCH; }).length;
function drawWizard(){
  const el=document.getElementById("agw"); if(!el||!WZ) return;
  const s=WZ.step, steps=2, MIN=AC.MIN_WEEK, n=wzWeek();
  const dots=`<div class="agw-dots">${[0,1].map(i=>`<i class="${i<=s?"on":""}"></i>`).join("")}</div>`;
  let h="";
  const must=WZ.forced?`<div class="agw-must">📌 Para jugar la liga: mínimo <b>${MIN} días entre semana</b> con hora. Con eso la IA os fija los partidos sola.</div>`:"";
  if(s===0){
    const opt=(sel,from)=>TIMES.filter(t=>!from||AC.hhmm(t)>=AC.hhmm(from)+AC.MATCH).map(t=>`<option ${t===sel?"selected":""}>${t}</option>`).join("");
    const row=d=>{ const r=WZ.hours[d], on=!!r, short=on&&AC.hhmm(r[1])-AC.hhmm(r[0])<AC.MATCH;
      return `<div class="agw-dr ${on?"on":""} ${d===6||d===0?"we":""}" style="--i:${WEEK.indexOf(d)}">
        <button class="agw-tg" data-agw-tg="${d}" aria-pressed="${on}"><span class="agw-sw"><i></i></span><b>${AC.DIAS[d]}</b></button>
        ${on?`<div class="agw-hr"><label><small>desde</small><select data-agw-h="${d}:0" aria-label="${AC.DIAS[d]} desde">${opt(r[0])}</select></label><span class="agw-dash">–</span><label><small>hasta</small><select data-agw-h="${d}:1" aria-label="${AC.DIAS[d]} hasta">${opt(r[1],r[0])}</select></label></div>
          ${d>=1&&d<=4?`<button class="agw-copy" data-agw-copy="${d}" title="Copiar a lunes–jueves">L–J</button>`:"<span></span>"}`:`<span class="agw-off">No puedo</span>`}
        ${short?`<em class="agw-short">Mínimo hora y media</em>`:""}</div>`; };
    h=`${must}<small class="agw-k">Paso 1 de 2</small><h2>¿Cuándo puedes jugar?</h2><p>Para cada día, desde qué hora y hasta cuándo. Ej.: lunes a jueves desde las 19:30, viernes desde las 15:30.</p>
      <div class="agw-count ${n>=MIN?"ok":""}"><div class="agw-meter">${[0,1,2,3,4].map(i=>`<i class="${i<n?"on":""}"></i>`).join("")}</div><span><b>${n}</b> de ${MIN} días entre semana como mínimo${n>=MIN?" ✓":""}</span></div>
      <div class="agw-quick"><button data-agw-preset="tardes">L–J desde 19:30 · V desde 15:30</button><button data-agw-preset="finde">+ Finde por la mañana</button><button data-agw-preset="clear">Borrar</button></div>
      <div class="agw-week">${WEEK.map(row).join("")}</div>`;
  } else {
    const t=today(), dowT=AC.dow(t), monday=AC.addDays(t,-((dowT+6)%7)), cells=[];
    const myDates=new Set(allMatches().filter(m=>m.date&&(m.a===myId()||m.b===myId())).map(m=>m.date));
    for(let i=0;i<35;i++){ const d=AC.addDays(monday,i), past=d<t, mk=WZ.marks[d], wd=AC.dow(d);
      const usual=!!WZ.hours[wd];
      cells.push(`<button class="agw-c ${past?"past":""} ${mk==="no"?"no":mk==="si"?"si":usual?"usual":""} ${d===t?"today":""}" ${past?"disabled":""} data-agw-c="${d}" aria-label="${AC.fmtDay(d)}"><span>${+d.slice(8)}</span>${myDates.has(d)?"<i>🎾</i>":""}</button>`); }
    h=`<small class="agw-k">Paso 2 de 2</small><h2>¿Algún día especial?</h2><p>Toca un día para marcar <b class="no">✕ no puedo</b> (viajes, cenas…) o <b class="si">✓ ese día puedo</b>. Si la IA ya te había puesto un partido ese día, lo mueve sola.</p>
      <div class="agw-cal"><div class="agw-wd">${WEEK.map(d=>`<span>${LETTER[d]}</span>`).join("")}</div><div class="agw-grid">${cells.join("")}</div></div>
      <div class="agw-legend"><span class="usual">Habitual</span><span class="no">No puedo</span><span class="si">Puedo seguro</span></div>`;
  }
  const can = s===0?n>=MIN||(!WZ.forced&&n>0):true;
  el.innerHTML=`<div class="agw-box">${WZ.forced?"":`<button class="agw-x" data-agw-close aria-label="Cerrar">×</button>`}${dots}<div class="agw-body">${h}</div>
    <div class="agw-nav">${s>0?`<button class="btn ghost" data-agw-back>Atrás</button>`:"<span></span>"}<button class="btn ball" data-agw-next ${can?"":"disabled"}>${s<steps-1?"Siguiente":"Guardar mi agenda"}</button></div></div>`;
}
async function finishWizard(){
  const me=myId(); if(!me||!WZ) return;
  const hours={}; Object.entries(WZ.hours).forEach(([d,r])=>{ if(r&&AC.hhmm(r[1])-AC.hhmm(r[0])>=AC.MATCH) hours[d]=r; });
  const marks={}; Object.entries(WZ.marks).forEach(([d,v])=>{ if(d>=today()&&(v==="no"||v==="si")) marks[d]=v; });
  const ok=await saveAvail({hours,marks});
  if(!ok) return;
  const pend=toPlan(me), found=pend.map(m=>plannerData(m)).filter(Boolean).filter(x=>x.r.status==="ok").length;
  const el=document.getElementById("agw");
  if(el) el.innerHTML=`<div class="agw-box agw-done"><div class="agw-check">✓</div><h2>¡Agenda lista!</h2>
    <p>La app cruzará tu agenda con la de cada rival y os fijará los partidos sola, con dos días de margen. ${pend.length?(found?`Ya hay hueco común en ${found} de tus ${pend.length} partido${pend.length>1?"s":""} por cuadrar.`:"Ahora toca que tus rivales rellenen la suya: les puedes avisar desde tu partido."):"Cuando tengas un partido por cuadrar, la app te propondrá los huecos."}</p>
    <button class="btn ball" data-agw-close>${pend.length?"Ver propuestas":"Hecho"}</button></div>`;
  celebrate();
}

/* ---------- Eventos ---------- */
document.addEventListener("change",e=>{
  const sel=e.target.closest&&e.target.closest("[data-agw-h]"); if(!sel||!WZ) return;
  const [d,i]=sel.dataset.agwH.split(":"), r=WZ.hours[d]; if(!r) return;
  r[+i]=sel.value;
  if(AC.hhmm(r[1])-AC.hhmm(r[0])<AC.MATCH){ const e2=Math.min(AC.hhmm(r[0])+AC.MATCH,23.5); r[1]=AC.fmtH(e2); }
  if(d>="1"&&d<="5") WZ.last=[...r];
  drawWizard();
});
document.addEventListener("click",async e=>{
  const t=e.target;
  if(t.closest("[data-ag-wizard]")){ e.preventDefault(); openWizard(); return; }
  if(document.getElementById("agw")){
    if(t.closest("[data-agw-close]")||(t.id==="agw"&&!(WZ&&WZ.forced))){ closeWizard(); Store.bump(); return; }
    const tg=t.closest("[data-agw-tg]"); if(tg){ const d=tg.dataset.agwTg; if(WZ.hours[d]) delete WZ.hours[d]; else WZ.hours[d]=(d==="0"||d==="6")?["10:00","14:00"]:[...WZ.last]; drawWizard(); return; }
    const cp=t.closest("[data-agw-copy]"); if(cp){ const r=WZ.hours[cp.dataset.agwCopy]; if(r) [1,2,3,4].forEach(d=>WZ.hours[d]=[...r]); drawWizard(); toast("Copiado de lunes a jueves"); return; }
    const p=t.closest("[data-agw-preset]"); if(p){ const k=p.dataset.agwPreset;
      if(k==="tardes"){ [1,2,3,4].forEach(d=>WZ.hours[d]=["19:30","23:00"]); WZ.hours[5]=["15:30","23:00"]; }
      else if(k==="finde"){ WZ.hours[6]=["09:00","14:00"]; WZ.hours[0]=["09:00","14:00"]; }
      else WZ.hours={};
      drawWizard(); return; }
    const c=t.closest("[data-agw-c]"); if(c&&!c.disabled){ const dd=c.dataset.agwC, cur=WZ.marks[dd]; WZ.marks[dd]=cur==="no"?"si":cur==="si"?undefined:"no"; if(!WZ.marks[dd]) delete WZ.marks[dd]; drawWizard(); return; }
    if(t.closest("[data-agw-back]")){ WZ.step=Math.max(0,WZ.step-1); drawWizard(); return; }
    if(t.closest("[data-agw-next]")){ if(WZ.step<1){ WZ.step++; drawWizard(); } else await finishWizard(); return; }
    return;
  }
  const pk=t.closest("[data-ag-pick]");
  if(pk){
    const me=myId(), mid=pk.dataset.agPick, m=getMatch(mid); if(!me||(m.a!==me&&m.b!==me)){ toast("Solo pueden elegir los dos jugadores del partido"); return; }
    const key=pk.dataset.key, list=picksOf(mid,me); const i=list.indexOf(key); i>=0?list.splice(i,1):list.push(key);
    if(await savePicks(mid,list.slice(0,12))){
      const k=AC.agreed(Agenda.plans[mid],m.a,m.b,today());
      if(k) closeMatch(mid,k); else if(i<0){ toast(`Propuesto. Avisamos a ${nm(m.a===me?m.b:m.a)}`); notifyRival(mid,me); }
      Store.bump(); refreshModal();
    }
    return;
  }
  const cu=t.closest("[data-ag-custom]"); if(cu){ const box=document.getElementById("agc-"+cu.dataset.agCustom); if(box) box.classList.toggle("hidden"); return; }
  const ad=t.closest("[data-ag-addc]");
  if(ad){
    const mid=ad.dataset.agAddc, box=document.getElementById("agc-"+mid), [di,ti]=box.querySelectorAll("input");
    if(!di.value||!ti.value){ toast("Elige día y hora"); return; }
    if(di.value<today()){ toast("Esa fecha ya ha pasado"); return; }
    const me=myId(), list=picksOf(mid,me), key=`${di.value}|${ti.value}`; if(!list.includes(key)) list.push(key);
    if(await savePicks(mid,list.slice(0,12))){ const m=getMatch(mid), k=AC.agreed(Agenda.plans[mid],m.a,m.b,today()); if(k) closeMatch(mid,k); else { toast("Propuesta enviada"); notifyRival(mid,me); } Store.bump(); refreshModal(); }
    return;
  }
  const ask=t.closest("[data-ag-ask]"); if(ask){ askRival(ask.dataset.agAsk); return; }
  const uf=t.closest("[data-ag-unfix]");
  if(uf){
    const mid=uf.dataset.agUnfix, me=myId(), m=getMatch(mid); if(!me||(m.a!==me&&m.b!==me)){ toast("Solo pueden cambiarla los dos jugadores"); return; }
    if(!uf.classList.contains("sure")){ uf.classList.add("sure"); uf.textContent="¿Seguro? Toca otra vez y la IA lo mueve"; setTimeout(()=>{ uf.classList.remove("sure"); uf.textContent="No podemos, moverlo"; },4000); return; }
    const base={...(Store.matches[mid]||{})}, w=windowOf(m), t0=today();
    // la IA busca otra fecha al momento (sin ese día, con un día de margen como poco)
    let s=null;
    try{ s=AC.autoPick({a:m.a,b:m.b,avA:Agenda.avail[m.a],avB:Agenda.avail[m.b],today:AC.addDays(t0,-1),nowHour:nowHour(),winStart:w?w.start:t0,winEnd:w?w.end:AC.addDays(t0,10),
      busy:busyMap(mid),prefTime:AC.prefTimes(allMatches().filter(x=>x.time),m.a,m.b),hist:histMap(),skip:[m.date]}); }catch(_){}
    const ok=await Store.setMatch(mid,s?{...base,date:s.date,time:s.time,auto:true}:{...base,date:"",time:"",auto:false});
    if(ok){ toast(s?`🔁 Movido a ${AC.label(s)}. Avisamos a ${nm(m.a===me?m.b:m.a)}`:`Fecha anulada. Avisamos a ${nm(m.a===me?m.b:m.a)} y os buscamos otro hueco`); Store.bump(); refreshModal(); }
    return;
  }
});

/* ---------- Ventana de bienvenida: «Mira aquí… olvida los aplazamientos» ----------
   Sale a quien aún no ha rellenado su agenda: como mucho una vez al día y 3 veces en total.
   ?agpop=1 en la URL la fuerza para probarla. */
function maybePopup(){
  const me=myId(); if(!me||!Agenda.ready||Agenda.blocked||filled(me)) return false;
  if(document.getElementById("gate")||document.getElementById("recap")||document.getElementById("agw")||document.getElementById("agp")||document.body.classList.contains("mo")) return false;
  let n=0, last=""; try{ n=+localStorage.getItem("am_agpop_n")||0; last=localStorage.getItem("am_agpop_d")||""; }catch(e){}
  const force=(location.search.match(/[?&]agpop=(\d)/)||[])[1];
  if(force){ n=+force-1; } else if(n>=3||last===today()) return true;
  try{ localStorage.setItem("am_agpop_n",n+1); localStorage.setItem("am_agpop_d",today()); }catch(e){}
  /* El gancho: el neuralizador, con destello */
  const V={img:"img/agenda-pop2.webp",pos:"40% 62%",kick:"Mira aquí 👆",title:"Seniors, Juniors",stamp:"¡FLASH!",flash:true};
  const el=document.createElement("div"); el.id="agp"; el.setAttribute("role","dialog"); el.setAttribute("aria-modal","true"); el.setAttribute("aria-label","Agenda inteligente");
  el.innerHTML=`${V.flash?'<div class="agp-flash" aria-hidden="true"></div>':""}<div class="agp-box"><button class="agw-x" data-agp-close aria-label="Cerrar">×</button>
    <div class="agp-img"><img src="${V.img}" alt="" style="object-position:${V.pos}"><span class="agp-stamp">${V.stamp}</span></div>
    <div class="agp-body"><small>${V.kick}</small><h2>${V.title}</h2>
    <p class="agp-lead">Vayamos a solucionar el gran mal de esta liga: <b>los aplazamientos</b> 📅🎾</p>
    <ol class="agp-steps">
      <li><span>1</span><p>Contestas <b>3 preguntas</b> (30 segundos): qué días sueles poder, a qué horas y qué días concretos no puedes.</p></li>
      <li><span>2</span><p>La app cruza tu agenda con la de tu rival y os propone <b>los huecos que os van bien a los dos</b>.</p></li>
      <li><span>3</span><p>Tocas <b>«me va bien»</b> y, en cuanto los dos marcáis el mismo hueco, <b>el partido se cierra solo</b>. Se acabaron los 40 mensajes de «¿y el jueves?».</p></li>
    </ol>
    <p class="agp-more">Además, cada mañana la app os avisará: <i>«Os va bien a los dos el martes a las 20:30, toca para cerrarlo»</i>.</p>
    <button class="btn ball agp-go" data-agp-go>🗓️ Montar mi agenda</button><button class="agp-later" data-agp-close>Luego</button></div></div>`;
  document.body.appendChild(el); document.body.classList.add("agw-on");
  return true;
}
/* Agenda obligatoria: quien no tenga 3 franjas entre semana no puede seguir sin rellenarla */
function maybeForce(){
  const me=myId(); if(!me||!(Store.member||Store.local)||!Agenda.ready||Agenda.blocked||AC.complete(Agenda.avail[me])) return;
  if(document.getElementById("gate")||document.getElementById("recap")||document.getElementById("agw")||document.getElementById("survey")||document.querySelector(".onb,#onb")) return;
  openWizard(true);
}
setInterval(maybeForce,1500);
document.addEventListener("click",e=>{
  const p=document.getElementById("agp"); if(!p) return;
  if(e.target.closest("[data-agp-go]")){ p.remove(); document.body.classList.remove("agw-on"); openWizard(); }
  else if(e.target.closest("[data-agp-close]")||e.target===p){ p.remove(); document.body.classList.remove("agw-on"); }
});

/* Enlaces de los avisos: #agenda (asistente) y #agenda-<partido> (ficha del partido) */
function route(){
  const h=location.hash; if(!h.startsWith("#agenda")) return;
  const go=()=>{ if(!(Store.member&&Agenda.ready&&!document.getElementById("gate"))) return false;
    const mid=h.slice(8); if(mid&&FX[mid]) openMatch(mid); else if(!filled(myId())) openWizard();
    else { const el=document.querySelector(".ag-wrap"); if(el) el.scrollIntoView({behavior:"smooth",block:"start"}); }
    history.replaceState(null,"",location.pathname+location.search+"#hoy"); return true; };
  if(!go()){ const iv=setInterval(()=>{ if(go()) clearInterval(iv); },600); setTimeout(()=>clearInterval(iv),20000); }
}
window.addEventListener("hashchange",route); route();
})();

/* Icono nuevo: en iPhone el icono de la pantalla de inicio no se actualiza solo (Android sí).
   A quien usa la app instalada en iPhone se le explica una vez cómo cambiarlo. */
(function(){
  const KEY="am_icon_v2";
  const ios=/iphone|ipad|ipod/i.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
  const standalone=navigator.standalone===true||(window.matchMedia&&matchMedia("(display-mode: standalone)").matches);
  const seen=()=>{ try{ return localStorage.getItem(KEY)==="1"; }catch(e){ return true; } };
  if(!ios||!standalone||seen()) return;
  const base=VIEWS.hoy;
  VIEWS.hoy=function(){
    const h=base(); if(seen()) return h;
    const card=`<div class="ico-new"><img src="apple-touch-icon.png?v=2" alt=""><div><b>Hay icono nuevo</b><span>El iPhone no lo cambia solo. Para verlo: mantén pulsado el icono de la app → <b>Eliminar app</b>. Luego, en Safari, abre esta web → <b>Compartir</b> → <b>Añadir a pantalla de inicio</b>. Al volver a entrar con tu cuenta de Google, todo sigue igual.</span><button data-ico-ok>Entendido</button></div></div>`;
    const k=h.indexOf("</section>"); return k>=0?h.slice(0,k+10)+card+h.slice(k+10):card+h;
  };
  document.addEventListener("click",e=>{ if(e.target.closest("[data-ico-ok]")){ try{ localStorage.setItem(KEY,"1"); }catch(_){} Store.bump(); } });
})();
