/* Intro del resumen: un avión cruza el cielo al atardecer, saltan los 10 jugadores en paracaídas,
   el avión cae en picado y aterriza en la pista 43 del Real Club de Polo; los 10 caen en la pista
   y la cámara se acerca al tuyo. Todo en canvas, sin vídeos ni librerías. */
(function(){
"use strict";
const DUR=10.4;
const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,k)=>a+(b-a)*k;
const ease=k=>k<.5?4*k*k*k:1-Math.pow(-2*k+2,3)/2;
const easeOut=k=>1-Math.pow(1-k,3);
const back=k=>{ const c=1.9; return 1+(c+1)*Math.pow(k-1,3)+c*Math.pow(k-1,2); };
const seg=(t,a,b)=>clamp((t-a)/(b-a));
const rnd=(s=>()=>(s=(s*16807)%2147483647)/2147483647)(43);

const PAL={ink:"#141210",cream:"#F3E8D2",paper:"#EADCC0",ox:"#8E2A2A",mustard:"#E8B931",teal:"#1E4E57",clay:"#C8673D",clayD:"#A9532F",grass:"#4F6B34",grassD:"#3C5428"};

/* ---------- sprites pintados una sola vez ---------- */
function mk(w,h){ const c=document.createElement("canvas"); c.width=Math.max(1,Math.ceil(w)); c.height=Math.max(1,Math.ceil(h)); return c; }
function cloudSprite(w,h,tone){
  const c=mk(w,h), g=c.getContext("2d");
  for(let i=0;i<26;i++){ const x=w*(.12+.76*rnd()), y=h*(.35+.4*rnd()), r=h*(.18+.22*rnd());
    const gr=g.createRadialGradient(x,y-r*.3,r*.1,x,y,r); gr.addColorStop(0,tone[0]); gr.addColorStop(.7,tone[1]); gr.addColorStop(1,"rgba(255,240,220,0)");
    g.fillStyle=gr; g.beginPath(); g.arc(x,y,r,0,7); g.fill(); }
  return c;
}
function grainTile(){
  const c=mk(160,160), g=c.getContext("2d"), d=g.createImageData(160,160);
  for(let i=0;i<d.data.length;i+=4){ const v=Math.random()*255; d.data[i]=d.data[i+1]=d.data[i+2]=v; d.data[i+3]=Math.random()<.5?22:8; }
  g.putImageData(d,0,0); return c;
}

/* ---------- avión de época, de perfil, mirando a la derecha. L = largo en px ---------- */
function drawPlane(g,L,t,opt={}){
  const u=v=>v*L;
  g.save();
  // sombra suave
  g.shadowColor="rgba(40,20,10,.35)"; g.shadowBlur=u(.04); g.shadowOffsetY=u(.02);
  // estabilizador vertical
  g.fillStyle=PAL.mustard; g.beginPath(); g.moveTo(u(.0),u(-.03)); g.lineTo(u(.05),u(-.2)); g.lineTo(u(.13),u(-.2)); g.lineTo(u(.22),u(-.05)); g.closePath(); g.fill();
  // fuselaje
  const fg=g.createLinearGradient(0,u(-.07),0,u(.07)); fg.addColorStop(0,"#FFF8EA"); fg.addColorStop(.45,PAL.cream); fg.addColorStop(1,"#B9A887");
  g.fillStyle=fg; g.beginPath();
  g.moveTo(u(.0),u(-.035));
  g.bezierCurveTo(u(.2),u(-.06),u(.6),u(-.068),u(.86),u(-.06));
  g.bezierCurveTo(u(.97),u(-.05),u(1.0),u(-.01),u(1.0),u(.005));
  g.bezierCurveTo(u(1.0),u(.04),u(.95),u(.062),u(.86),u(.064));
  g.bezierCurveTo(u(.6),u(.07),u(.25),u(.06),u(.04),u(.012));
  g.closePath(); g.fill();
  g.shadowColor="transparent";
  // franja granate y filete mostaza
  g.save(); g.clip();
  g.fillStyle=PAL.ox; g.fillRect(0,u(.012),L,u(.022));
  g.fillStyle=PAL.mustard; g.fillRect(0,u(.036),L,u(.006));
  g.restore();
  // ventanillas
  g.fillStyle="#2A3B44";
  for(let i=0;i<9;i++){ const x=u(.42+i*.045); if(x>u(.84)) break; rr(g,x,u(-.033),u(.022),u(.026),u(.008)); g.fill(); }
  // cabina
  g.fillStyle="#2A3B44"; g.beginPath(); g.moveTo(u(.885),u(-.045)); g.quadraticCurveTo(u(.95),u(-.045),u(.975),u(-.02)); g.lineTo(u(.9),u(-.02)); g.closePath(); g.fill();
  g.fillStyle="rgba(255,255,255,.55)"; g.fillRect(u(.9),u(-.04),u(.02),u(.008));
  // puerta (abierta mientras saltan)
  g.fillStyle=opt.door?"#1B1410":"#D9C9A8"; rr(g,u(.3),u(-.044),u(.05),u(.09),u(.01)); g.fill();
  g.strokeStyle="rgba(60,40,20,.5)"; g.lineWidth=Math.max(1,u(.003)); g.stroke();
  // matrícula
  g.fillStyle=PAL.ox; g.font=`700 ${u(.03)}px "Inter Tight",Inter,Arial,sans-serif`; g.fillText("ALC-43",u(.1),u(.004));
  // ala y motor
  g.fillStyle="#C9B896"; g.beginPath(); g.ellipse(u(.56),u(.042),u(.2),u(.022),-.03,0,7); g.fill();
  g.fillStyle="#9E8E6E"; g.beginPath(); g.ellipse(u(.62),u(.05),u(.08),u(.034),0,0,7); g.fill();
  g.fillStyle=PAL.ox; g.beginPath(); g.ellipse(u(.69),u(.05),u(.012),u(.03),0,0,7); g.fill();
  // hélice: disco borroso
  g.fillStyle="rgba(40,30,20,.22)"; g.beginPath(); g.ellipse(u(.705),u(.05),u(.008),u(.1),0,0,7); g.fill();
  const a=t*90; g.strokeStyle="rgba(30,20,10,.55)"; g.lineWidth=u(.008);
  g.beginPath(); g.moveTo(u(.705),u(.05)-Math.cos(a)*u(.1)); g.lineTo(u(.705),u(.05)+Math.cos(a)*u(.1)); g.stroke();
  // hélice del morro
  g.fillStyle="rgba(40,30,20,.2)"; g.beginPath(); g.ellipse(u(1.005),u(.005),u(.008),u(.11),0,0,7); g.fill();
  // tren de aterrizaje
  if(opt.gear){ g.strokeStyle="#3A3028"; g.lineWidth=u(.008);
    g.beginPath(); g.moveTo(u(.6),u(.07)); g.lineTo(u(.6),u(.12)); g.stroke();
    g.fillStyle="#1E1915"; g.beginPath(); g.arc(u(.6),u(.125),u(.022),0,7); g.fill();
    g.beginPath(); g.arc(u(.08),u(.03),u(.012),0,7); g.fill(); }
  g.restore();
}
function rr(g,x,y,w,h,r){ g.beginPath(); g.moveTo(x+r,y); g.arcTo(x+w,y,x+w,y+h,r); g.arcTo(x+w,y+h,x,y+h,r); g.arcTo(x,y+h,x,y,r); g.arcTo(x,y,x+w,y,r); g.closePath(); }

/* ---------- paracaidista: recorte real del jugador colgando de una vela de su color ---------- */
function drawJumper(g,p,x,y,s,open,sway,landed,collapse){
  // s = altura del cuerpo en px
  g.save(); g.translate(x,y);
  const cw=s*1.9*open, ch=cw*.55, cy=-s*1.55;
  if(open>0.02&&collapse<1){
    g.save();
    // la vela se viene abajo detrás del jugador al aterrizar
    const k=easeOut(collapse); g.globalAlpha*=1-k;
    g.translate(lerp(0,s*.7,k),lerp(0,s*1.1,k)); g.rotate(sway*.06+k*.5); g.scale(1,lerp(1,.4,k));
    // cuerdas
    g.strokeStyle="rgba(40,30,25,.55)"; g.lineWidth=Math.max(.6,s*.012);
    for(let i=0;i<=6;i++){ const ex=-cw/2+cw*i/6; g.beginPath(); g.moveTo(ex,cy+ch*.05); g.lineTo(lerp(-s*.12,s*.12,i/6),-s*.42); g.stroke(); }
    // vela con gajos
    g.beginPath(); g.moveTo(-cw/2,cy);
    g.bezierCurveTo(-cw/2,cy-ch*1.25,cw/2,cy-ch*1.25,cw/2,cy);
    for(let i=6;i>0;i--){ const x0=-cw/2+cw*i/6, x1=-cw/2+cw*(i-1)/6; g.quadraticCurveTo((x0+x1)/2,cy-ch*.18,x1,cy); }
    g.closePath();
    const cg=g.createLinearGradient(-cw/2,0,cw/2,0); cg.addColorStop(0,shade(p.color,-.25)); cg.addColorStop(.5,p.color); cg.addColorStop(1,shade(p.color,-.35));
    g.fillStyle=cg; g.fill(); g.save(); g.clip();
    for(let i=1;i<6;i+=2){ g.fillStyle="rgba(243,232,210,.55)"; g.fillRect(-cw/2+cw*i/6,cy-ch*1.3,cw/6,ch*1.4); }
    g.restore();
    g.strokeStyle="rgba(20,18,16,.35)"; g.lineWidth=Math.max(.6,s*.01); g.stroke();
    // inicial en la vela
    if(cw>40){ g.fillStyle=PAL.ink; g.font=`italic 800 ${cw*.22}px "Inter Tight",Inter,Arial,sans-serif`; g.textAlign="center"; g.fillText(p.first[0],0,cy-ch*.42); }
    g.restore();
  }
  // piernas (el recorte es de cintura para arriba)
  const leg=landed?0:Math.sin(sway*2)*.18;
  g.fillStyle="#22252E";
  g.save(); g.translate(-s*.09,-s*.02); g.rotate(leg); rr(g,-s*.07,0,s*.14,s*.46,s*.05); g.fill(); g.fillStyle="#F3E8D2"; rr(g,-s*.08,s*.4,s*.17,s*.08,s*.03); g.fill(); g.restore();
  g.fillStyle="#22252E";
  g.save(); g.translate(s*.09,-s*.02); g.rotate(-leg); rr(g,-s*.07,0,s*.14,s*.46,s*.05); g.fill(); g.fillStyle="#F3E8D2"; rr(g,-s*.09,s*.4,s*.17,s*.08,s*.03); g.fill(); g.restore();
  // torso: recorte real
  const img=p.img; if(img&&img.naturalWidth){ const bw=s*.78, bh=bw*img.naturalHeight/img.naturalWidth; g.drawImage(img,-bw/2,-bh+s*.06,bw,bh); }
  else { g.fillStyle=p.color; g.beginPath(); g.arc(0,-s*.6,s*.2,0,7); g.fill(); }
  g.restore();
}
function shade(hex,k){ const n=parseInt(hex.slice(1),16); let r=n>>16,gg=(n>>8)&255,b=n&255;
  const f=v=>Math.round(k<0?v*(1+k):v+(255-v)*k); return `rgb(${f(r)},${f(gg)},${f(b)})`; }

/* ---------- la escena ---------- */
function Intro(host,opt){
  const cv=document.createElement("canvas"); cv.className="rc-intro";
  const skip=document.createElement("button"); skip.className="rc-intro-skip"; skip.setAttribute("data-nostep",""); skip.textContent="Saltar intro ›";
  const wrap=document.createElement("div"); wrap.className="rc-intro-wrap"; wrap.append(cv,skip); host.appendChild(wrap);
  const g=cv.getContext("2d");
  let W=0,H=0,dpr=1;
  const resize=()=>{ dpr=Math.min(2,window.devicePixelRatio||1); W=host.clientWidth||innerWidth; H=host.clientHeight||innerHeight; cv.width=W*dpr; cv.height=H*dpr; cv.style.width=W+"px"; cv.style.height=H+"px"; build(); };
  const P=opt.players, meI=Math.max(0,P.findIndex(p=>p.id===opt.me));
  // orden en la pista: el tuyo en el centro
  const order=P.map((p,i)=>i).filter(i=>i!==meI); order.splice(4,0,meI);
  let S={};
  function build(){
    S.clouds=[0,1,2].map(i=>cloudSprite(W*(.7+i*.25),H*(.16+i*.05),i===2?["rgba(255,236,214,.95)","rgba(248,206,170,.6)"]:["rgba(255,228,200,.8)","rgba(236,170,140,.45)"]));
    S.grain=grainTile();
  }
  /* proyección de la escena de tierra: X a lo largo de la pista, Z profundidad (m) */
  const cam={h:13,yH:.33};
  const proj=(X,Z,alt=0)=>{ const f=W*.95; return {x:W/2+f*X/Z, y:H*cam.yH+f*(cam.h-alt)/Z, k:f/Z}; };
  const Z0=16, ZW=10.97, HL=11.885;
  function drawSky(t,oy){
    const sg=g.createLinearGradient(0,oy,0,oy+H*1.25);
    sg.addColorStop(0,"#1D3B52"); sg.addColorStop(.42,"#B9685A"); sg.addColorStop(.72,"#EBA46C"); sg.addColorStop(1,"#F4D7A2");
    g.fillStyle=sg; g.fillRect(0,oy,W,H*1.25+2);
    // sol
    const sx=W*.72, sy=oy+H*.66, r=W*.16;
    let gl=g.createRadialGradient(sx,sy,r*.2,sx,sy,r*3.2); gl.addColorStop(0,"rgba(255,226,160,.9)"); gl.addColorStop(1,"rgba(255,200,140,0)");
    g.fillStyle=gl; g.fillRect(0,oy,W,H*1.25);
    g.fillStyle="#FFE3A6"; g.beginPath(); g.arc(sx,sy,r,0,7); g.fill();
    g.fillStyle="rgba(185,104,90,.55)"; for(let i=0;i<5;i++) g.fillRect(sx-r,sy+r*(.15+i*.18),r*2,r*(.05+i*.012));
    // nubes con parallax
    S.clouds.forEach((c,i)=>{ const sp=[18,34,60][i], y=oy+H*[.18,.38,.56][i];
      const x=((-t*sp)%(W*1.6))+W*[.1,.7,.2][i]; g.globalAlpha=[.75,.85,.95][i];
      g.drawImage(c,x,y); g.drawImage(c,x+W*1.6,y); g.drawImage(c,x-W*1.6,y); g.globalAlpha=1; });
  }
  /* posición del avión en el cielo */
  const planeA=t=>{ const v=W*.42, L=W*.62; let x=-L*.55+v*t, y=H*.3+Math.sin(t*2.2)*4, a=-.02;
    const dd=t-2.9; if(dd>0){ x+=v*.35*dd*dd; y+=H*.9*dd*dd; a=-.02+Math.min(1.0,dd*1.25); }
    return {x,y,a,L}; };
  const doorAt=t=>{ const p=planeA(t); const dx=p.L*(.325-.5), dy=p.L*.045; return {x:p.x+dx*Math.cos(p.a)-dy*Math.sin(p.a), y:p.y+dx*Math.sin(p.a)+dy*Math.cos(p.a)}; };
  const jumpT=i=>1.5+i*.16;
  function jumperA(i,t){ // en el cielo
    const t0=jumpT(i); if(t<t0) return null; const dt=t-t0, d=doorAt(t0), v=W*.42;
    const open=clamp(back(seg(dt,.55,1.05))), drag=open>0?1:0;
    const x=d.x+v*(1-Math.exp(-dt*2.4))/2.4 - dt*W*.06*drag + Math.sin(dt*2+i)*6*open;
    const y=d.y+ (open<.05? H*.32*dt*dt : H*.32*.3 + (dt-.55)*H*.1);
    return {x,y,open,sway:Math.sin(dt*2.4+i)};
  }
  function drawGround(t,oy){
    g.save(); g.translate(0,oy);
    // cielo bajo el horizonte de la escena de tierra
    const hy=H*cam.yH;
    const sg=g.createLinearGradient(0,0,0,hy); sg.addColorStop(0,"#EBA46C"); sg.addColorStop(1,"#F4D7A2"); g.fillStyle=sg; g.fillRect(0,0,W,hy+1);
    // montaña de Collserola, silueta
    g.fillStyle="#7E8C6A"; g.beginPath(); g.moveTo(0,hy); for(let x=0;x<=W;x+=W/12) g.lineTo(x,hy-H*(.03+.025*Math.sin(x*.013+1)+.012*Math.sin(x*.05))); g.lineTo(W,hy); g.fill();
    // césped
    const gg=g.createLinearGradient(0,hy,0,H); gg.addColorStop(0,"#6E7F48"); gg.addColorStop(1,PAL.grassD); g.fillStyle=gg; g.fillRect(0,hy,W,H-hy);
    // bandas de corte del césped
    for(let z=40;z>12;z-=3){ const a=proj(0,z).y, b=proj(0,z-1.5).y; g.fillStyle="rgba(255,255,255,.035)"; g.fillRect(0,a,W,b-a); }
    // pistas vecinas
    [-30,30].forEach(off=>court(off,Z0,false,.8));
    court(0,Z0+16,false,.6);
    // pinos al fondo
    for(let i=0;i<22;i++){ const X=-40+i*3.9+Math.sin(i*3.1)*1.5, Z=40+Math.sin(i)*2, p=proj(X,Z); const r=p.k*2.6;
      g.fillStyle="#3E4F2C"; g.beginPath(); g.ellipse(p.x,p.y-r*1.6,r*1.5,r*.9,0,0,7); g.fill(); g.fillStyle="#5B4632"; g.fillRect(p.x-r*.12,p.y-r*1.2,r*.24,r*1.2); }
    // valla y cartel de la 43
    const f1=proj(-HL-3,Z0+ZW+3), f2=proj(HL+3,Z0+ZW+3), fh=f1.k*3;
    g.fillStyle="rgba(30,60,50,.85)"; g.fillRect(f1.x,f1.y-fh,f2.x-f1.x,fh);
    g.strokeStyle="rgba(243,232,210,.15)"; g.lineWidth=1; for(let x=f1.x;x<f2.x;x+=4){ g.beginPath(); g.moveTo(x,f1.y-fh); g.lineTo(x+fh*.3,f1.y); g.stroke(); }
    const sp=proj(-HL+1,Z0+ZW+3), sw=sp.k*7, sh=sp.k*2.2;
    g.fillStyle=PAL.cream; g.fillRect(sp.x,sp.y-fh*.95,sw,sh); g.strokeStyle=PAL.ox; g.lineWidth=2; g.strokeRect(sp.x+2,sp.y-fh*.95+2,sw-4,sh-4);
    g.fillStyle=PAL.ox; g.font=`700 ${sh*.42}px "Inter Tight",Inter,Arial,sans-serif`; g.textAlign="left"; g.fillText("PISTA 43",sp.x+sh*.25,sp.y-fh*.95+sh*.62);
    const sp2=proj(HL-9,Z0+ZW+3);
    g.fillStyle=PAL.ox; g.fillRect(sp2.x,sp2.y-fh*.95,sp.k*9,sh); g.fillStyle=PAL.cream; g.font=`italic 800 ${sh*.55}px "Inter Tight",Inter,Arial,sans-serif`; g.fillText("Real Club de Polo",sp2.x+sh*.3,sp2.y-fh*.95+sh*.7);
    // la pista 43
    court(0,Z0,true,1);
    // seto en primer plano, desenfocado (profundidad de campo)
    const fy=proj(0,Z0-3.2).y;
    g.save(); g.filter="blur(3px)"; g.fillStyle="#2C3B22";
    g.beginPath(); g.moveTo(-20,H+20); for(let x=-20;x<=W+20;x+=W/14) g.lineTo(x,fy+H*.03+Math.sin(x*.07)*H*.012+Math.sin(x*.21)*H*.008); g.lineTo(W+20,H+20); g.fill();
    g.fillStyle="#3E5230"; for(let i=0;i<16;i++){ const x=i*W/15+Math.sin(i*7)*8, y=fy+H*.05+Math.sin(i*3)*H*.01; g.beginPath(); g.arc(x,y,W*.06,0,7); g.fill(); }
    g.restore();
    // luz dorada de atardecer sobre toda la escena
    g.fillStyle="rgba(255,170,90,.12)"; g.fillRect(0,0,W,H);
    g.restore();
  }
  function court(X0,Zn,hero,alpha){
    const q=(X,Z)=>proj(X0+X,Z);
    const run=4, side=2;
    g.globalAlpha=alpha;
    poly([q(-HL-run,Zn-side),q(HL+run,Zn-side),q(HL+run,Zn+ZW+side),q(-HL-run,Zn+ZW+side)],PAL.clayD);
    poly([q(-HL,Zn),q(HL,Zn),q(HL,Zn+ZW),q(-HL,Zn+ZW)],PAL.clay);
    if(hero){ // textura de tierra batida
      for(let i=0;i<120;i++){ const p=q(-HL+rnd()*HL*2,Zn+rnd()*ZW); g.fillStyle=`rgba(${rnd()<.5?"120,50,25":"240,170,120"},.12)`; g.fillRect(p.x,p.y,p.k*.4,p.k*.15); }
    }
    g.strokeStyle="rgba(250,244,230,.92)"; g.lineWidth=Math.max(1,proj(0,Zn+5).k*.08);
    const L=(a,b)=>{ g.beginPath(); g.moveTo(a.x,a.y); g.lineTo(b.x,b.y); g.stroke(); };
    L(q(-HL,Zn),q(HL,Zn)); L(q(-HL,Zn+ZW),q(HL,Zn+ZW)); L(q(-HL,Zn),q(-HL,Zn+ZW)); L(q(HL,Zn),q(HL,Zn+ZW));
    const s1=1.37; L(q(-HL,Zn+s1),q(HL,Zn+s1)); L(q(-HL,Zn+ZW-s1),q(HL,Zn+ZW-s1));
    L(q(-6.4,Zn+s1),q(-6.4,Zn+ZW-s1)); L(q(6.4,Zn+s1),q(6.4,Zn+ZW-s1)); L(q(-6.4,Zn+ZW/2),q(6.4,Zn+ZW/2));
    // red
    const n1=q(0,Zn-.9), n2=q(0,Zn+ZW+.9), nh=n1.k*1.0;
    g.strokeStyle="rgba(20,18,16,.7)"; g.lineWidth=Math.max(1,n1.k*.05); L(n1,n2);
    g.strokeStyle="rgba(250,244,230,.95)"; g.lineWidth=Math.max(1,n1.k*.07);
    g.beginPath(); g.moveTo(n1.x,n1.y-nh); g.lineTo(n2.x,n2.y-n2.k*1.0); g.stroke();
    g.fillStyle="rgba(20,18,16,.25)"; poly([{x:n1.x,y:n1.y-nh},{x:n2.x,y:n2.y-n2.k},n2,n1]);
    if(hero){ // 43 pintado en el fondo de la pista
      const c=q(-HL+3.2,Zn+ZW/2); g.save(); g.translate(c.x,c.y); g.scale(1,.45); g.fillStyle="rgba(250,244,230,.85)";
      g.font=`italic 800 ${c.k*4.2}px "Inter Tight",Inter,Arial,sans-serif`; g.textAlign="center"; g.fillText("43",0,c.k*1.4); g.restore(); }
    g.globalAlpha=1;
  }
  function poly(pts,fill){ g.beginPath(); pts.forEach((p,i)=>i?g.lineTo(p.x,p.y):g.moveTo(p.x,p.y)); g.closePath(); if(fill){ g.fillStyle=fill; } g.fill(); }
  /* avión aterrizando en la pista (escena de tierra) */
  const planeB=t=>{ const tA=5.0, tT=6.05, tS=7.35, Zp=Z0+ZW*.62;
    if(t<tA) return null;
    let X,alt,a;
    if(t<tT){ const k=seg(t,tA,tT); X=lerp(-48,-11,k); alt=lerp(30,0,easeOut(k)); a=lerp(.28,-.05,k); }
    else { const k=seg(t,tT,tS); X=lerp(-11,5.5,easeOut(k)); alt=Math.max(0,Math.sin(k*9)*.25*(1-k)); a=-.05+Math.sin(k*14)*.02*(1-k); }
    return {X,Z:Zp,alt,a,skid:t>=tT&&t<tS+.2};
  };
  /* paracaidistas aterrizando */
  const landT=i=>6.45+order.indexOf(i)*.17;
  const spot=i=>{ const k=order.indexOf(i); return {X:-6.3+k*1.4, Z:Z0+1.5+(k%2)*1.2}; };
  function jumperB(i,t){ const tl=landT(i), s=spot(i); const alt=Math.max(0,(tl-t)*7.5);
    const sw=Math.sin(t*2.1+i); const X=s.X+sw*.5*Math.min(1,alt/6);
    return {X,Z:s.Z,alt,landed:t>=tl,collapse:seg(t,tl,tl+.7),sway:sw}; }
  /* partículas de polvo */
  const dust=[];
  function puff(x,y,k,n){ for(let i=0;i<n;i++) dust.push({x,y,vx:(Math.random()-.5)*k*3,vy:-Math.random()*k*1.2,r:k*(.6+Math.random()),life:1}); }
  function stepDust(dt){ for(const p of dust){ p.x+=p.vx*dt; p.y+=p.vy*dt; p.vy+=dt*4; p.r+=dt*p.r*.9; p.life-=dt*.9; } for(let i=dust.length-1;i>=0;i--) if(dust[i].life<=0) dust.splice(i,1);
    dust.forEach(p=>{ g.fillStyle=`rgba(222,170,130,${.18*p.life})`; g.beginPath(); g.arc(p.x,p.y,p.r,0,7); g.fill(); }); }
  const smoke=[];
  function stepSmoke(dt){ for(const p of smoke){ p.r+=dt*14; p.life-=dt*.55; p.y-=dt*6; } for(let i=smoke.length-1;i>=0;i--) if(smoke[i].life<=0) smoke.splice(i,1);
    smoke.forEach(p=>{ g.fillStyle=`rgba(70,60,58,${.32*p.life})`; g.beginPath(); g.arc(p.x,p.y,p.r,0,7); g.fill(); }); }
  let lastT=0, landedFx=new Set(), touch=false;
  function frame(t){
    const dt=Math.max(0,Math.min(.05,t-lastT)); lastT=t;
    g.setTransform(dpr,0,0,dpr,0,0); g.clearRect(0,0,W,H);
    // cámara: paneo vertical del cielo a la pista entre 4.1 y 5.1 s
    const pan=ease(seg(t,4.1,5.1)), oyA=-pan*H, oyB=H-pan*H;
    // temblor al tocar tierra
    const sh=t>6.05&&t<6.6?(1-seg(t,6.05,6.6))*6:0;
    g.save(); g.translate((Math.random()-.5)*sh,(Math.random()-.5)*sh);
    // acercamiento final a tu jugador
    const zk=ease(seg(t,8.55,9.8));
    let focus=null;
    if(t>4.1){
      const j=jumperB(meI,t), p=proj(j.X,j.Z); focus={x:p.x,y:p.y+oyB-p.k*1.2};
      if(zk>0){ const z=lerp(1,2.6,zk); g.translate(W/2,H*.56); g.scale(z,z); g.translate(-lerp(W/2,focus.x,zk),-lerp(H*.56,focus.y,zk)); }
    }
    if(pan<1){ g.save(); drawSky(t,oyA); g.translate(0,oyA); skyActors(t,dt); g.restore(); }
    if(pan>0){ drawGround(t,oyB); g.save(); g.translate(0,oyB); groundActors(t,dt); g.restore(); }
    g.restore();
    post(t,zk,focus);
  }
  function skyActors(t,dt){
    const p=planeA(t);
    // estela de humo en picado
    if(t>2.9&&Math.random()<.9){ const tail=p.L*(-.48); smoke.push({x:p.x+tail*Math.cos(p.a),y:p.y+tail*Math.sin(p.a),r:p.L*.02,life:1}); }
    stepSmoke(dt);
    // los que ya han saltado quedan detrás del avión
    P.forEach((pl,i)=>{ const j=jumperA(i,t); if(!j||j.y>H*1.2) return; drawJumper(g,pl,j.x,j.y,H*.055,j.open,j.sway,false,0); });
    g.save(); g.translate(p.x,p.y); g.rotate(p.a); g.translate(-p.L*.5,0); drawPlane(g,p.L,t,{door:t>1.4&&t<3}); g.restore();
  }
  function groundActors(t,dt){
    // sombras de los paracaidistas
    P.forEach((pl,i)=>{ const j=jumperB(i,t); const p=proj(j.X,j.Z); const a=clamp(1-j.alt/35); g.fillStyle=`rgba(40,20,10,${.18*a})`; g.beginPath(); g.ellipse(p.x,p.y,p.k*.9*(.5+a*.5),p.k*.3,0,0,7); g.fill(); });
    const pb=planeB(t);
    const draw=[];
    if(pb){ draw.push({z:pb.Z,f:()=>{ const p=proj(pb.X,pb.Z,pb.alt), g0=proj(pb.X,pb.Z), L=p.k*16;
      g.fillStyle=`rgba(40,20,10,${.3*clamp(1-pb.alt/30)})`; g.beginPath(); g.ellipse(g0.x,g0.y,L*.45,L*.05,0,0,7); g.fill();
      if(pb.skid){ if(!touch){ touch=true; puff(g0.x+L*.1,g0.y,g0.k,26); } if(Math.random()<.8) puff(g0.x+L*.1,g0.y,g0.k*.6,2); }
      g.save(); g.translate(p.x,p.y-L*.125); g.rotate(-pb.a); g.translate(-L*.5,0); drawPlane(g,L,t,{gear:true}); g.restore(); }}); }
    P.forEach((pl,i)=>{ const j=jumperB(i,t); if(j.alt>60) return; draw.push({z:j.Z-.01,f:()=>{ const p=proj(j.X,j.Z,j.alt);
      if(j.landed&&!landedFx.has(i)){ landedFx.add(i); puff(proj(j.X,j.Z).x,proj(j.X,j.Z).y,p.k*.35,6); }
      const dim=t>8.55&&i!==meI?1-.55*ease(seg(t,8.55,9.4)):1; g.globalAlpha=dim;
      drawJumper(g,pl,p.x,p.y,p.k*2.1,.78,j.sway,j.landed,j.collapse); g.globalAlpha=1; }}); });
    draw.sort((a,b)=>b.z-a.z).forEach(d=>d.f());
    stepDust(dt);
    // etiqueta con el nombre bajo cada uno cuando ya están en la pista
    if(t>7.6){ const a=seg(t,7.6,8.1); P.forEach((pl,i)=>{ if(i!==meI) return; const j=jumperB(i,t); if(!j.landed) return; const p=proj(j.X,j.Z);
      const me=i===meI, fs=me?p.k*.75:p.k*.55; g.globalAlpha=a*(t>8.55&&!me?1-ease(seg(t,8.55,9.2)):1);
      g.font=`700 ${fs}px "Inter Tight",Inter,Arial,sans-serif`; g.textAlign="center"; const w=g.measureText(pl.first.toUpperCase()).width+fs;
      g.fillStyle=me?PAL.mustard:PAL.cream; rr(g,p.x-w/2,p.y+p.k*.35,w,fs*1.5,fs*.3); g.fill();
      g.fillStyle=PAL.ink; g.fillText(pl.first.toUpperCase(),p.x,p.y+p.k*.35+fs*1.08); g.globalAlpha=1; }); }
  }
  /* rótulos, grano, viñeta y destellos */
  function post(t,zk,focus){
    g.setTransform(dpr,0,0,dpr,0,0);
    // fuga de luz de película
    const lk=.18+.08*Math.sin(t*1.7);
    let lg=g.createRadialGradient(W*.95,H*.08,0,W*.95,H*.08,W*1.1); lg.addColorStop(0,`rgba(255,140,60,${lk})`); lg.addColorStop(1,"rgba(255,140,60,0)");
    g.globalCompositeOperation="screen"; g.fillStyle=lg; g.fillRect(0,0,W,H); g.globalCompositeOperation="source-over";
    // viñeta
    const vg=g.createRadialGradient(W/2,H/2,Math.min(W,H)*.35,W/2,H/2,Math.max(W,H)*.75); vg.addColorStop(0,"rgba(0,0,0,0)"); vg.addColorStop(1,"rgba(20,10,5,.55)");
    g.fillStyle=vg; g.fillRect(0,0,W,H);
    // rótulos
    const cap=(txt,a,b,y)=>{ const k=seg(t,a,a+.35)*(1-seg(t,b-.3,b)); if(k<=0) return; g.globalAlpha=k;
      g.font=`700 ${Math.min(W*.034,15)}px "Inter Tight",Inter,Arial,sans-serif`; g.textAlign="center"; const w=g.measureText(txt).width+26;
      g.fillStyle="rgba(20,18,16,.72)"; rr(g,W/2-w/2,y,w,30,4); g.fill(); g.fillStyle=PAL.cream; g.fillText(txt,W/2,y+20); g.globalAlpha=1; };
    const by=H-96-(opt.safe||0);
    cap("VUELO ALC-43 · DESTINO: PISTA 43",.25,1.7,by);
    cap("10 A BORDO. 10 PARACAÍDAS.",1.7,2.95,by);
    cap("MAYDAY, MAYDAY…",2.95,4.6,by);
    cap("REAL CLUB DE POLO · BARCELONA",5.2,7.4,by);
    // gran sello «Pista 43»
    const st=seg(t,7.25,7.7), stOut=1-seg(t,8.4,8.8);
    if(st>0&&stOut>0){ g.save(); g.globalAlpha=stOut; g.translate(W/2,H*.2); g.rotate(-.06); const sc=lerp(2.4,1,easeOut(st)); g.scale(sc,sc);
      const w=Math.min(W*.78,340), h=w*.34; g.fillStyle=PAL.cream; rr(g,-w/2,-h/2,w,h,8); g.fill(); g.strokeStyle=PAL.ox; g.lineWidth=3; rr(g,-w/2+6,-h/2+6,w-12,h-12,5); g.stroke();
      g.fillStyle=PAL.ox; g.textAlign="center"; g.font=`italic 800 ${h*.62}px "Inter Tight",Inter,Arial,sans-serif`; g.fillText("Pista 43",0,h*.2);
      g.restore(); }
    // titular final
    const hk=seg(t,8.85,9.45);
    if(hk>0){ const bg=g.createLinearGradient(0,0,0,H*.45); bg.addColorStop(0,`rgba(20,18,16,${.75*hk})`); bg.addColorStop(1,"rgba(20,18,16,0)"); g.fillStyle=bg; g.fillRect(0,0,W,H*.45);
      g.save(); g.globalAlpha=hk; g.textAlign="center"; g.fillStyle=PAL.cream; g.shadowColor="rgba(0,0,0,.45)"; g.shadowBlur=18;
      let fs=Math.min(W*.13,64); g.font=`italic 800 ${fs}px "Inter Tight",Inter,Arial,sans-serif`;
      while(g.measureText("tu Wrapped de la ida ya está aquí").width>W*.88&&fs>20){ fs-=2; g.font=`italic 800 ${fs}px "Inter Tight",Inter,Arial,sans-serif`; }
      g.fillText(`${opt.name},`,W/2,H*.16+ (1-hk)*20); g.fillStyle=PAL.mustard; g.fillText("tu Wrapped de la ida ya está aquí",W/2,H*.16+fs*1.02+(1-hk)*20); g.restore(); }
    // grano
    g.globalAlpha=.9; const gp=g.createPattern(S.grain,"repeat"); g.save(); g.translate((t*997)%160,(t*613)%160); g.fillStyle=gp; g.fillRect(-160,-160,W+320,H+320); g.restore(); g.globalAlpha=1;
    // arañazos de película
    if(Math.random()<.25){ g.strokeStyle="rgba(255,250,240,.18)"; g.lineWidth=1; const x=Math.random()*W; g.beginPath(); g.moveTo(x,0); g.lineTo(x+Math.random()*6,H); g.stroke(); }
    // fundido de salida a crema
    const out=seg(t,9.85,DUR); if(out>0){ g.fillStyle=`rgba(243,232,210,${out})`; g.fillRect(0,0,W,H); }
    const inn=1-seg(t,0,.5); if(inn>0){ g.fillStyle=`rgba(20,18,16,${inn})`; g.fillRect(0,0,W,H); }
  }
  /* ---------- sonido: motor, viento, picado, golpe y derrape (Web Audio, sin archivos) ---------- */
  let AC=null;
  function sound(){
    if(opt.muted) return; try{ AC=new (window.AudioContext||window.webkitAudioContext)(); }catch(e){ return; }
    const now=AC.currentTime, out=AC.createGain(); out.gain.value=.55; out.connect(AC.destination);
    const noise=()=>{ const b=AC.createBuffer(1,AC.sampleRate*2,AC.sampleRate), d=b.getChannelData(0); for(let i=0;i<d.length;i++) d[i]=Math.random()*2-1; const s=AC.createBufferSource(); s.buffer=b; s.loop=true; return s; };
    // motor
    const eng=AC.createGain(); eng.gain.setValueAtTime(0,now); eng.gain.linearRampToValueAtTime(.32,now+.6); eng.gain.setValueAtTime(.32,now+2.9); eng.gain.linearRampToValueAtTime(.0,now+4.6);
    const lp=AC.createBiquadFilter(); lp.type="lowpass"; lp.frequency.value=420; lp.connect(eng); eng.connect(out);
    [62,65.5].forEach(f=>{ const o=AC.createOscillator(); o.type="sawtooth"; o.frequency.setValueAtTime(f,now); o.frequency.linearRampToValueAtTime(f*1.6,now+4.2); o.connect(lp); o.start(now); o.stop(now+4.8); });
    const lfo=AC.createOscillator(), lg=AC.createGain(); lfo.frequency.value=22; lg.gain.value=.12; lfo.connect(lg); lg.connect(eng.gain); lfo.start(now); lfo.stop(now+4.8);
    // viento
    const w=noise(), wf=AC.createBiquadFilter(); wf.type="bandpass"; wf.frequency.value=700; wf.Q.value=.6; const wg=AC.createGain();
    wg.gain.setValueAtTime(0,now); wg.gain.linearRampToValueAtTime(.18,now+1); wg.gain.linearRampToValueAtTime(.3,now+4); wg.gain.linearRampToValueAtTime(.08,now+6); wg.gain.linearRampToValueAtTime(0,now+DUR);
    w.connect(wf); wf.connect(wg); wg.connect(out); w.start(now); w.stop(now+DUR);
    // silbido del picado
    const wh=AC.createOscillator(), whg=AC.createGain(); wh.type="sine"; wh.frequency.setValueAtTime(1500,now+2.9); wh.frequency.exponentialRampToValueAtTime(420,now+4.5);
    whg.gain.setValueAtTime(0,now+2.9); whg.gain.linearRampToValueAtTime(.12,now+3.2); whg.gain.linearRampToValueAtTime(0,now+4.6); wh.connect(whg); whg.connect(out); wh.start(now+2.9); wh.stop(now+4.7);
    // golpe al tocar tierra y derrape
    const th=AC.createOscillator(), thg=AC.createGain(); th.frequency.setValueAtTime(90,now+6.05); th.frequency.exponentialRampToValueAtTime(30,now+6.5);
    thg.gain.setValueAtTime(.7,now+6.05); thg.gain.exponentialRampToValueAtTime(.001,now+6.7); th.connect(thg); thg.connect(out); th.start(now+6.05); th.stop(now+6.8);
    const sk=noise(), skf=AC.createBiquadFilter(); skf.type="bandpass"; skf.frequency.value=1800; skf.Q.value=1.2; const skg=AC.createGain();
    skg.gain.setValueAtTime(0,now+6.05); skg.gain.linearRampToValueAtTime(.22,now+6.15); skg.gain.linearRampToValueAtTime(0,now+7.4); sk.connect(skf); skf.connect(skg); skg.connect(out); sk.start(now+6.05); sk.stop(now+7.5);
    // velas que se abren
    P.forEach((_,i)=>{ const at=now+jumpT(i)+.6, s=noise(), f=AC.createBiquadFilter(), gg=AC.createGain(); f.type="highpass"; f.frequency.value=900;
      gg.gain.setValueAtTime(.0,at); gg.gain.linearRampToValueAtTime(.12,at+.02); gg.gain.exponentialRampToValueAtTime(.001,at+.25); s.connect(f); f.connect(gg); gg.connect(out); s.start(at); s.stop(at+.3); });
  }
  /* ---------- bucle ---------- */
  let raf=0, t0=0, done=null, finished=false;
  const finish=()=>{ if(finished) return; finished=true; cancelAnimationFrame(raf); try{ AC&&AC.close(); }catch(e){}
    wrap.classList.add("gone"); setTimeout(()=>wrap.remove(),600); window.removeEventListener("resize",resize); done&&done(); };
  skip.addEventListener("click",e=>{ e.stopPropagation(); finish(); });
  resize(); window.addEventListener("resize",resize);
  return {
    play(){ return new Promise(res=>{ done=res; sound(); t0=performance.now();
      const loop=n=>{ const t=(n-t0)/1000; if(t>=DUR){ frame(DUR); finish(); return; } frame(t); raf=requestAnimationFrame(loop); }; raf=requestAnimationFrame(loop); }); },
    frame, finish
  };
}

/* ---------- Intro en vídeo real (escenas generadas con Google Flow y montadas) ----------
   Se prepara al abrir el resumen para que cargue mientras está la tarjeta de embarque.
   play() se llama dentro del toque de «Embarcar» para que suene en iPhone. */
function VideoIntro(src){
  const wrap=document.createElement("div"); wrap.className="rc-intro-wrap rc-vintro";
  const v=document.createElement("video"); v.className="rc-intro-video";
  v.setAttribute("playsinline",""); v.setAttribute("webkit-playsinline",""); v.preload="auto"; v.poster=src.replace(/intro\.mp4.*/,"poster.jpg"); v.src=src;
  const skip=document.createElement("button"); skip.className="rc-intro-skip"; skip.setAttribute("data-nostep",""); skip.textContent="Saltar intro ›";
  const end=document.createElement("div"); end.className="rc-vend";
  wrap.append(v,end,skip);
  let done=null, over=false, failT=0;
  const finish=r=>{ if(over) return; over=true; clearTimeout(failT); try{ v.pause(); }catch(e){}
    wrap.classList.add("gone"); setTimeout(()=>wrap.remove(),700); done&&done(r); };
  skip.addEventListener("click",e=>{ e.stopPropagation(); finish("ok"); });
  return {
    el:wrap,
    attach(host){ if(!wrap.parentNode) host.appendChild(wrap); },
    play(opt){
      const p=new Promise(r=>done=r);
      v.muted=!!opt.muted;
      const st=v.play(); if(st&&st.catch) st.catch(()=>{ v.muted=true; v.play().catch(()=>finish("fail")); });
      // si en 6 s no ha arrancado (mala red), se pasa a la intro dibujada
      failT=setTimeout(()=>{ if(v.currentTime<.2) finish("fail"); },6000);
      v.addEventListener("error",()=>finish("fail"));
      // Final sin cortes: 2,5 s antes de acabar el vídeo la imagen se acerca y se oscurece poco a poco,
      // baja el sonido y van entrando la foto, el texto y el botón sobre los últimos segundos del plano
      let shown=false;
      const showEnd=()=>{ if(shown||over) return; shown=true;
        end.innerHTML=`<div class="rc-vend-in"><img src="${opt.body}" alt=""><small>Americana Legends Cup · Vol. 1</small><h2><span>${opt.name},</span><em>tu Wrapped de la ida ya está aquí</em></h2><button class="rc-vgo" data-nostep>Ver mi Wrapped ▶</button></div>`;
        end.style.setProperty("--c",opt.color||"#E3FF3B"); wrap.classList.add("ending"); requestAnimationFrame(()=>end.classList.add("on"));
        skip.classList.add("hide");
        // el plano no se congela: pasa a cámara lenta y sigue acercándose mientras entra la tarjeta
        const v0=v.volume, t0=performance.now(); const fade=n=>{ const k=Math.min(1,(n-t0)/3000);
          try{ v.volume=Math.max(.15,v0*(1-k*.85)); v.playbackRate=Math.max(.45,1-k*.55); }catch(e){} if(k<1&&!over) requestAnimationFrame(fade); }; requestAnimationFrame(fade);
        end.querySelector(".rc-vgo").addEventListener("click",e=>{ e.stopPropagation(); if(wrap.classList.contains("leaving")) return;
          wrap.classList.add("leaving"); setTimeout(()=>finish("ok"),650); }); };
      v.addEventListener("timeupdate",()=>{ if(v.duration&&v.currentTime>=v.duration-3.6) showEnd(); });
      v.addEventListener("ended",showEnd);
      return p;
    }
  };
}
window.RecapIntroVideo=VideoIntro;

function load(src){ return new Promise(r=>{ const i=new Image(); i.onload=()=>r(i); i.onerror=()=>r(null); i.src=src; }); }
window.RecapIntro={
  DUR,
  async create(host,opt){
    const players=await Promise.all(opt.players.map(async p=>({...p,img:await load(p.body)||await load(p.head)})));
    try{ await Promise.race([Promise.all([document.fonts.load('italic 800 40px "Inter Tight"'),document.fonts.load('700 14px "Inter Tight"')]),new Promise(r=>setTimeout(r,1200))]); }catch(e){}
    return Intro(host,{...opt,players});
  }
};
})();
