/* =====================================================================
   TLC · Marcador IA (beta) — dentro de la ficha de cada partido
   1. Cámara (o un vídeo grabado, para probar)  2. Calibración: 4 toques
   3. Quién está en el lado de la cámara y quién saca  4. Partido:
      la IA sigue la bola y propone cada punto con su confianza;
      ALTA → se apunta sola (con Deshacer) · MEDIA → pide confirmar · BAJA → pregunta.
      Los botones manuales mandan siempre.
   El vídeo NO sale del móvil: todo se procesa aquí. Se guarda en el partido
   el marcador, el estado y un registro de cada decisión (para medir y mejorar la IA).
   ===================================================================== */
(function () {
  if (!window.TLCVision || !window.TLCRules) return;
  const V = TLCVision, R = TLCRules, WW = 640, WH = 360, FPS = 30, LOST = 45;
  let A = null;
  const $ = s => A && A.el.querySelector(s);
  const pid = side => A.m[side];                       // "a"/"b" → id de jugador
  const nmS = side => nm(A.m[side]);

  /* ---------- Abrir / cerrar ---------- */
  function open(mid) {
    const m = getMatch(mid); if (!m || !m.a || !m.b) return;
    close();
    const el = document.createElement("div"); el.id = "ai-live"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Marcador IA");
    document.body.appendChild(el); document.body.classList.add("ai-on");
    A = { mid, m, el, step: "src", taps: [], hist: [], log: [], debug: true, iaOn: true, i: 0, rally: null, pending: null, toastT: 0 };
    const prev = m.ai && m.ai.st && !m.ai.st.done && m.status === "live" ? m.ai : null;
    if (prev) { A.st = prev.st; A.log = prev.log || []; A.resume = true; }
    drawStep();
  }
  function close() {
    if (!A) return;
    cancelAnimationFrame(A.raf); if (A.vfc && A.video && A.video.cancelVideoFrameCallback) A.video.cancelVideoFrameCallback(A.vfc);
    if (A.stream) A.stream.getTracks().forEach(t => t.stop());
    if (A.lock) A.lock.release().catch(() => {});
    if (A.url) URL.revokeObjectURL(A.url);
    if (A.video) A.video.remove();
    A.el.remove(); document.body.classList.remove("ai-on"); A = null;
  }

  /* ---------- Pasos ---------- */
  function drawStep() {
    const s = A.step, m = A.m;
    if (s === "src") {
      A.el.innerHTML = `<div class="ail-card">
        <button class="ail-x" data-ail="close" aria-label="Cerrar">×</button>
        <small class="ail-k">Marcador IA · beta</small><h2>${esc(nm(m.a))} <em>vs</em> ${esc(nm(m.b))}</h2>
        ${A.resume ? `<div class="ail-note ok">Hay un partido a medias (${esc(scoreText({ sets: R.toSets(A.st) }))}). Al calibrar seguirá desde ahí.</div>` : ""}
        <ol class="ail-steps"><li><b>Pon el móvil quieto</b> en la valla o en un trípode, detrás del fondo, lo más alto posible y en horizontal.</li>
          <li><b>Que se vea la pista entera</b>, con las dos esquinas de individuales de tu lado.</li><li><b>Enchúfalo</b> si puedes: la IA gasta batería.</li></ol>
        <p class="ail-honest">La IA aún está aprendiendo: <b>propone</b> cada punto y solo lo apunta sola cuando está muy segura. Tú puedes corregir siempre. El vídeo no sale de tu móvil.</p>
        <button class="btn ball ail-big" data-ail="cam">📷 Usar la cámara</button>
        <label class="btn ghost ail-big">🎞️ Probar con un vídeo grabado<input type="file" accept="video/*" data-ail="file" hidden></label>
      </div>`;
      return;
    }
    if (s === "calib") {
      const c = V.CALIB[A.taps.length], got = A.taps.filter(Boolean).length;
      A.el.innerHTML = `<div class="ail-stage"><div class="ail-frame"><canvas class="ail-cv" width="${WW}" height="${WH}"></canvas></div>
        <div class="ail-bar"><div class="ail-calib-t">${c ? `<small>Calibración · punto ${A.taps.length + 1} de ${V.CALIB.length} · ${got} marcados (mínimo 4)</small><b>Toca: ${esc(c.txt)}</b>`
          : A.calib ? `<small>Calibración</small><b>¿Encajan las líneas verdes con la pista?</b>` : `<small>Calibración</small><b>No encaja: hacen falta 4 puntos bien marcados y no todos en la misma línea. Repite.</b>`}</div>
          <div class="ail-row">${A.taps.length ? `<button class="btn ghost" data-ail="redo">Repetir</button>` : `<button class="btn ghost" data-ail="close">Cancelar</button>`}
          ${c ? `<button class="btn ghost" data-ail="skip">No se ve, saltar</button>` : ""}
          ${!c && A.calib ? `<button class="btn ball" data-ail="calib-ok">Sí, encaja</button>` : ""}</div></div></div>`;
      drawCalib(); return;
    }
    if (s === "setup") {
      const face = (side, attr, on) => `<button class="ail-face ${on ? "on" : ""}" data-ail="${attr}" data-side="${side}" style="--c:${col(m[side])}"><img src="${IMG(m[side])}" alt=""><span>${esc(nm(m[side]))}</span></button>`;
      A.el.innerHTML = `<div class="ail-card"><small class="ail-k">Antes de empezar</small><h2>¿Quién está en el lado de la cámara?</h2>
        <div class="ail-faces">${face("a", "near", A.near === "a")}${face("b", "near", A.near === "b")}</div>
        <h2>¿Quién saca primero?</h2><div class="ail-faces">${face("a", "first", A.first === "a")}${face("b", "first", A.first === "b")}</div>
        <button class="btn ball ail-big" data-ail="start" ${A.near && A.first ? "" : "disabled"}>Empezar el partido</button></div>`;
      return;
    }
    if (s === "live") {
      A.el.innerHTML = `<div class="ail-stage live">
        <div class="ail-frame"><canvas class="ail-cv" width="${WW}" height="${WH}"></canvas><div class="ail-sb"></div><div class="ail-prop" hidden></div></div>
        <div class="ail-bar">
          <div class="ail-status"></div>
          <div class="ail-pts">${["a", "b"].map(sd => `<button class="ail-pt" data-ail="pt" data-side="${sd}" style="--c:${col(m[sd])}"><img src="${IMG(m[sd])}" alt=""><span>Punto ${esc(nm(m[sd]))}</span></button>`).join("")}</div>
          <div class="ail-row small"><button data-ail="fault">Falta de saque</button><button data-ail="let">Let</button><button data-ail="undo">↩ Deshacer</button>
            <button data-ail="ia">${A.iaOn ? "⏸ Pausar IA" : "▶ Activar IA"}</button><button data-ail="debug">${A.debug ? "🙈 Ocultar trazos" : "👁 Ver lo que ve la IA"}</button><label class="ail-imp">📥 Análisis de vídeo<input type="file" accept=".json,.jsonl,application/json" data-ail="import" hidden></label><button data-ail="end">Salir</button></div>
        </div></div>`;
      paintScore(); paintStatus(); return;
    }
    if (s === "end") {
      const sm = R.summary(A.st), rows = [["Puntos ganados", "puntos"], ["1.º saque dentro", "primerosDentro", "%"], ["Ganados con 1.º", "ganadosPrimer", "%"], ["Ganados con 2.º", "ganadosSegundo", "%"], ["Dobles faltas", "doblesFaltas"], ["Ganados al resto", "ganadosAlResto"], ["Mejor racha", "mejorRacha"]];
      const ia = A.log.filter(x => x.pred), ok = ia.filter(x => x.final && x.pred.w === x.final.w && !x.undone);
      A.el.innerHTML = `<div class="ail-card"><small class="ail-k">Final</small><h2>${esc(nm(A.st.winner === "a" ? m.a : m.b))} gana ${esc(scoreText({ sets: R.toSets(A.st) }))}</h2>
        <table class="ail-st"><tr><th>${esc(nm(m.a))}</th><th></th><th>${esc(nm(m.b))}</th></tr>${rows.map(([l, k, u]) => `<tr><td>${sm.a[k] == null ? "–" : sm.a[k] + (u || "")}</td><td>${l}</td><td>${sm.b[k] == null ? "–" : sm.b[k] + (u || "")}</td></tr>`).join("")}</table>
        <p class="ail-honest">La IA propuso ${ia.length} de ${A.st.n} puntos y acertó ${ok.length}. ${ia.length ? "" : "Con tan pocos datos aún no puede valorarse."} Todo queda guardado para medirla y mejorarla.</p>
        <button class="btn ball ail-big" data-ail="close">Cerrar</button></div>`;
    }
  }

  /* ---------- Fuente de vídeo ---------- */
  async function startCam() {
    try {
      A.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
    } catch (e) { toast("No hay permiso para la cámara. Actívalo en los ajustes del navegador."); return; }
    try { A.lock = await navigator.wakeLock.request("screen"); } catch (_) {}
    useVideo(v => { v.srcObject = A.stream; });
  }
  function startFile(f) { A.url = URL.createObjectURL(f); useVideo(v => { v.src = A.url; v.loop = false; }); A.isFile = true; }
  function useVideo(set) {
    const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.setAttribute("playsinline", ""); v.className = "ail-src"; set(v);
    document.body.appendChild(v);                       // en iPhone el vídeo tiene que estar en la página para decodificarse
    A.video = v; A.work = document.createElement("canvas"); A.work.width = WW; A.work.height = WH; A.wctx = A.work.getContext("2d", { willReadFrequently: true });
    v.addEventListener("loadeddata", () => { A.step = "calib"; drawStep(); if (A.isFile) { v.pause(); v.currentTime = 0.3; } }, { once: true });
    v.play().catch(() => {});
  }

  /* ---------- Calibración ---------- */
  function drawCalib() {
    const cv = $(".ail-cv"); if (!cv || !A.video) return; const g = cv.getContext("2d");
    cancelAnimationFrame(A.raf);
    const paint = () => {
      if (!A || A.step !== "calib") return;
      g.drawImage(A.video, 0, 0, WW, WH);
      A.taps.forEach((t, k) => { if (!t) return; const [x, y] = t; g.strokeStyle = "#E3FF3B"; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 7, 0, 7); g.stroke(); g.fillStyle = "#E3FF3B"; g.font = "bold 13px sans-serif"; g.fillText(k + 1, x + 9, y - 9); });
      if (A.calib) drawCourt(g, "#5BFF7A", 2);
      if (!A.isFile) A.raf = requestAnimationFrame(paint);
    };
    paint();
    if (A.isFile) A.video.addEventListener("seeked", paint, { once: true });
    cv.onpointerdown = e => {
      if (A.taps.length >= V.CALIB.length) return;
      const r = cv.getBoundingClientRect(), x = (e.clientX - r.left) * WW / r.width, y = (e.clientY - r.top) * WH / r.height;
      A.taps.push([x, y]); if (navigator.vibrate) navigator.vibrate(8);
      afterTap();
    };
  }
  function afterTap() { if (A.taps.length >= V.CALIB.length) A.calib = V.calibrate(A.taps); drawStep(); }
  function drawCourt(g, color, w) {
    const Hi = A.calib.Hi; g.strokeStyle = color; g.lineWidth = w; g.beginPath();
    V.courtLines().forEach(([p, q]) => { const a = V.apply(Hi, p[0], p[1]), b = V.apply(Hi, q[0], q[1]); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); });
    g.stroke();
  }

  /* ---------- Partido ---------- */
  function startMatch() {
    if (!A.st) A.st = R.create({ first: A.first, near: A.near });
    A.det = new V.BallDetector({ calib: A.calib }); A.det.scale = WW / 1024;
    A.tr = new V.Tracker(); A.ev = new V.EventDetector(A.calib); A.trail = [];
    A.step = "live"; drawStep(); save("start");
    if (A.isFile) { A.video.currentTime = 0; A.video.play().catch(() => {}); }
    loop();
  }
  function loop() {
    const v = A.video;
    const tick = () => {
      if (!A || A.step !== "live") return;
      if (v.readyState >= 2 && !v.paused && !v.ended) frame();
      if (v.ended && A.isFile) { if (A.rally) endRally(); if (!A.endedShown) { A.endedShown = true; showToast("El vídeo ha terminado. Puedes seguir apuntando a mano o salir."); } }
      if (v.requestVideoFrameCallback) A.vfc = v.requestVideoFrameCallback(tick); else A.raf = requestAnimationFrame(tick);
    };
    tick();
  }
  function frame() {
    const i = A.i++, g = A.wctx; g.drawImage(A.video, 0, 0, WW, WH);
    const img = g.getImageData(0, 0, WW, WH);
    let p = null;
    if (A.iaOn) {
      const c = A.det.process(img); p = A.tr.push(i, c); const e = A.ev.push(p);
      const rl = A.rally;
      if (p) { if (!rl) A.rally = { start: i, last: i, seen: 0, events: [] }; A.rally.seen++; A.rally.last = i; }
      if (e && A.rally) A.rally.events.push(e);
      if (A.rally && i - A.rally.last > LOST) endRally();
    }
    // pintar
    const cv = $(".ail-cv"); if (!cv) return; const o = cv.getContext("2d");
    o.putImageData(img, 0, 0);
    if (A.debug) {
      drawCourt(o, "rgba(91,255,122,.55)", 1);
      if (p) A.trail.push(p); A.trail = A.trail.filter(t => i - t[0] < 20);
      o.strokeStyle = "#E3FF3B"; o.lineWidth = 2; o.beginPath(); A.trail.forEach(([, x, y], k) => (k ? o.lineTo(x, y) : o.moveTo(x, y))); o.stroke();
      if (p) { o.beginPath(); o.arc(p[1], p[2], 6, 0, 7); o.stroke(); }
      (A.rally ? A.rally.events : []).forEach(e => { o.strokeStyle = e.kind === "bote" ? "#5BFF7A" : "#4FB3FF"; o.beginPath(); o.arc(e.x, e.y, 9, 0, 7); o.stroke(); });
    }
    if (i % 15 === 0) paintStatus();
  }
  function endRally() {
    const rl = A.rally; A.rally = null; A.tr = new V.Tracker(); A.ev = new V.EventDetector(A.calib);
    if (!rl || rl.last - rl.start < 15 || A.st.done) return;
    if (A.pending) return;                                 // primero hay que resolver lo anterior
    const st = A.st, serverSide = R.server(st) === st.near ? "near" : "far";
    const deuce = (st.game.a + st.game.b) % 2 === 0;
    const cov = rl.seen / (rl.last - rl.start + 1);
    const prop = V.judge(rl.events, { serverSide, deuce, coverage: cov });
    const toSide = w => (w ? (w === "near" ? st.near : R.O(st.near)) : null);
    const pred = { w: toSide(prop.w), kind: prop.kind || "punto", why: prop.why, conf: prop.conf };
    const meta = { cov: +cov.toFixed(2), ev: rl.events.slice(0, 30).map(e => [e.i - rl.start, e.kind[0], +e.g[0].toFixed(2), +e.g[1].toFixed(2)]) };
    if (pred.conf === "alta" && (pred.kind === "falta" || pred.w)) { apply(pred, "auto", meta); return; }
    A.pending = { pred, meta }; paintProp();
  }

  /* ---------- Aplicar decisiones al motor de reglas ---------- */
  function apply(dec, how, meta) {
    // dec: {kind:"punto"|"falta"|"let", w:"a"|"b"} · how: auto | confirmado | corregido | manual
    const before = A.st; A.hist.push(before); if (A.hist.length > 60) A.hist.shift();
    let st = before;
    if (dec.kind === "falta" || dec.kind === "falta?") st = R.fault(st);
    else if (dec.kind === "let") st = R.letServe(st);
    else st = R.point(st, dec.w, { how: dec.why || how });
    A.st = st;
    const pred = A.pending ? A.pending.pred : (how === "auto" ? dec : null);
    A.log.push({ t: Date.now(), n: st.n, how, pred: pred && { w: pred.w || null, k: pred.kind, why: pred.why || "", c: pred.conf || "" },
      final: { w: dec.w || null, k: dec.kind }, ...(meta || (A.pending && A.pending.meta) || {}) });
    A.pending = null; paintProp();
    if (A.queue && A.queue.length) setTimeout(nextQueued, 0);
    if (how === "auto") showToast(`IA: ${dec.kind === "falta" ? "falta de saque" : "punto para " + nmS(dec.w)}${dec.why ? " · " + dec.why : ""}`, true);
    if (navigator.vibrate) navigator.vibrate(dec.kind === "falta" ? 8 : 18);
    paintScore(true); save(); if (st.done) { A.step = "end"; drawStep(); }
  }
  function undo() {
    if (!A.hist.length) { toast("No hay nada que deshacer"); return; }
    A.st = A.hist.pop(); const last = [...A.log].reverse().find(x => !x.undone); if (last) last.undone = true;
    A.pending = null; paintProp(); paintScore(); save(); toast("Último punto deshecho");
  }

  /* ---------- Guardar en el partido (lo ven todos en directo) ---------- */
  let saveT = 0;
  function save(kind) {
    clearTimeout(saveT);
    const go = () => {
      if (!A) return;
      const base = { ...(Store.matches[A.mid] || {}) };
      const doc = { ...base, status: A.st.done ? "done" : "live", sets: R.toSets(A.st),
        ai: { v: 1, at: Date.now(), by: (S.me && P[S.me]) ? S.me : "", st: A.st, log: A.log.slice(-500) } };
      if (A.m.playoff) { doc.a = A.m.a; doc.b = A.m.b; }
      Store.setMatch(A.mid, doc);
    };
    if (kind === "start" || A.st.done) go(); else saveT = setTimeout(go, 600);
  }

  /* ---------- Pintar marcador y avisos ---------- */
  function paintScore(anim) {
    const el = $(".ail-sb"); if (!el) return; const st = A.st, L = R.label(st), sets = R.toSets(st), srv = R.server(st), pr = R.pressure(st);
    el.innerHTML = ["a", "b"].map(sd => `<div class="ail-sbr" style="--c:${col(A.m[sd])}">
      <img src="${IMG(A.m[sd])}" alt=""><b>${esc(nm(A.m[sd]))}</b><i class="ail-srv ${srv === sd ? "on" : ""}" title="Saca"></i>
      ${sets.map(s => `<span class="ail-set">${s[sd]}${s.tb ? `<sup>${s.tb[sd]}</sup>` : ""}</span>`).join("")}<span class="ail-gp ${anim ? "pop" : ""}">${L[sd]}</span></div>`).join("")
      + `<div class="ail-sbx">${st.serveN === 2 ? "<em>2.º saque</em>" : ""}${L.txt ? `<em>${L.txt}</em>` : ""}${pr ? `<em class="hot">Bola de ${pr.kind} · ${esc(nmS(pr.w))}</em>` : ""}${st.near ? `<em>Lado cámara: ${esc(nmS(st.near))}</em>` : ""}</div>`;
  }
  function paintStatus() {
    const el = $(".ail-status"); if (!el) return;
    el.innerHTML = !A.iaOn ? `<span class="off">IA en pausa · marcador manual</span>` : A.pending ? `<span class="wait">Esperando tu confirmación</span>`
      : A.rally ? `<span class="on">● IA siguiendo la bola</span>` : `<span class="on dim">● IA mirando la pista</span>`;
  }
  function paintProp() {
    const el = $(".ail-prop"); if (!el) return;
    paintStatus();
    if (!A.pending) { el.hidden = true; return; }
    const p = A.pending.pred, lbl = { alta: "segura", media: "bastante segura", baja: "no está segura" }[p.conf] || "";
    el.hidden = false;
    if (p.kind && p.kind.startsWith("falta")) {
      el.innerHTML = `<small>La IA (${lbl}): ${esc(p.why)}</small><b>¿Falta de saque de ${esc(nmS(R.server(A.st)))}?</b>
        <div class="ail-row"><button class="btn ball" data-ail="ok-fault">Sí, falta</button><button class="btn ghost" data-ail="dismiss">No, siguió el punto</button></div>`;
    } else if (p.w && p.conf !== "baja") {
      el.innerHTML = `<small>La IA (${lbl}): ${esc(p.why)}</small><b>¿Punto para ${esc(nmS(p.w))}?</b>
        <div class="ail-row"><button class="btn ball" data-ail="ok-pt">Sí</button><button class="btn ghost" data-ail="pt-fix" data-side="${R.O(p.w)}">No, para ${esc(nmS(R.O(p.w)))}</button><button class="btn ghost" data-ail="dismiss">Ignorar</button></div>`;
    } else {
      el.innerHTML = `<small>La IA no está segura${p.why ? ": " + esc(p.why) : ""}</small><b>¿Quién ha ganado el punto?</b>
        <div class="ail-row">${["a", "b"].map(sd => `<button class="btn ${p.w === sd ? "ball" : "ghost"}" data-ail="pt-fix" data-side="${sd}">${esc(nmS(sd))}</button>`).join("")}<button class="btn ghost" data-ail="ok-fault">Falta</button><button class="btn ghost" data-ail="dismiss">Ignorar</button></div>`;
    }
  }
  function showToast(t, withUndo) {
    clearTimeout(A.toastT); let el = $(".ail-toast");
    if (!el) { el = document.createElement("div"); el.className = "ail-toast"; A.el.appendChild(el); }
    el.innerHTML = `<span>${esc(t)}</span>${withUndo ? `<button data-ail="undo">Deshacer</button>` : ""}`; el.classList.add("on");
    A.toastT = setTimeout(() => el && el.classList.remove("on"), 5000);
  }

  /* ---------- Eventos ---------- */
  document.addEventListener("change", e => {
    const f = e.target.closest && e.target.closest('[data-ail="file"]'); if (f && f.files && f.files[0] && A) startFile(f.files[0]);
    const im = e.target.closest && e.target.closest('[data-ail="import"]'); if (im && im.files && im.files[0] && A) importEvents(im.files[0]);
  });

  /* ---------- Resultado del servicio de visión (events.jsonl o JSON del servicio) ----------
     Solo usa las decisiones de punto: faltas de saque y ganadores. Lo dudoso (UNKNOWN o confianza baja)
     se pregunta; lo de confianza media se confirma; solo lo de confianza alta se apunta solo. */
  async function importEvents(file) {
    let evs = [];
    try {
      const txt = await file.text(), t = txt.trim();
      evs = t.startsWith("{") && !t.includes("\n{") ? (JSON.parse(t).events || []) : t.split("\n").filter(Boolean).map(l => JSON.parse(l));
    } catch (_) { toast("No es un fichero de análisis válido"); return; }
    const keep = evs.filter(e => ["FIRST_SERVE_FAULT", "SECOND_SERVE_FAULT", "POINT_WINNER", "UNKNOWN"].includes(e.type)).sort((a, b) => a.frame - b.frame);
    A.queue = keep.map(e => ({ src: e, kind: e.type.includes("FAULT") ? "falta" : e.type === "POINT_WINNER" ? "punto" : "?", side: e.side || null,
      conf: e.type === "UNKNOWN" ? "baja" : e.level, why: `${e.reason} · ${Math.floor(e.t / 60)}:${String(Math.round(e.t % 60)).padStart(2, "0")}` }));
    toast(`${A.queue.length} decisiones del vídeo: ${A.queue.filter(q => q.conf === "alta").length} seguras, el resto te las pregunto`);
    nextQueued();
  }
  function nextQueued() {
    while (A && A.queue && A.queue.length && !A.pending && !A.st.done) {
      const q = A.queue.shift(), st = A.st;
      const w = q.side ? (q.side === "near" ? st.near : R.O(st.near)) : null;
      const pred = { w, kind: q.kind === "?" ? "punto" : q.kind, why: q.why, conf: q.conf };
      const meta = { from: "video", frame: q.src.frame, ev: [], cov: (q.src.evidence && q.src.evidence.coverage) || null };
      if (q.conf === "alta" && (q.kind === "falta" || w)) { apply({ kind: q.kind, w, why: q.why }, "auto", meta); continue; }
      A.pending = { pred, meta }; paintProp();
    }
  }
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-ail]"); if (!b || !A) { const o = e.target.closest("[data-ai-open]"); if (o && isAdm()) open(o.dataset.aiOpen); return; }
    const k = b.dataset.ail, sd = b.dataset.side;
    if (k === "close") return close();
    if (k === "cam") return startCam();
    if (k === "redo") { A.taps = []; A.calib = null; return drawStep(); }
    if (k === "skip") { A.taps.push(null); return afterTap(); }
    if (k === "calib-ok") { cancelAnimationFrame(A.raf); if (A.resume) { A.near = A.st.near; A.first = A.st.server; return startMatch(); } A.step = "setup"; return drawStep(); }
    if (k === "near") { A.near = sd; return drawStep(); }
    if (k === "first") { A.first = sd; return drawStep(); }
    if (k === "start") return startMatch();
    if (k === "pt") return apply({ kind: "punto", w: sd }, A.pending ? "corregido" : "manual");
    if (k === "fault") return apply({ kind: "falta" }, "manual");
    if (k === "let") return apply({ kind: "let" }, "manual");
    if (k === "undo") return undo();
    if (k === "ia") { A.iaOn = !A.iaOn; A.rally = null; b.textContent = A.iaOn ? "⏸ Pausar IA" : "▶ Activar IA"; return paintStatus(); }
    if (k === "debug") { A.debug = !A.debug; b.textContent = A.debug ? "🙈 Ocultar trazos" : "👁 Ver lo que ve la IA"; return; }
    if (k === "ok-pt") return apply({ kind: "punto", w: A.pending.pred.w, why: A.pending.pred.why }, "confirmado");
    if (k === "ok-fault") return apply({ kind: "falta" }, A.pending && A.pending.pred.kind.startsWith("falta") ? "confirmado" : "corregido");
    if (k === "pt-fix") return apply({ kind: "punto", w: sd }, "corregido");
    if (k === "dismiss") { if (A.pending) A.log.push({ t: Date.now(), n: A.st.n, how: "ignorado", pred: { w: A.pending.pred.w, k: A.pending.pred.kind, why: A.pending.pred.why, c: A.pending.pred.conf }, final: null, ...A.pending.meta }); A.pending = null; paintProp(); return nextQueued(); }
    if (k === "end") { if (confirm("¿Salir del Marcador IA? El marcador queda guardado y puedes seguir luego.")) { save("start"); close(); } }
  });

  /* ---------- En la ficha del partido: botón y, para quien mira, el juego en curso ---------- */
  const isAdm = () => { try { return !!(typeof Store !== "undefined" && Store.isAdmin); } catch (e) { return false; } };
  const prevOpen = window.openMatch;
  window.openMatch = function (id) {
    const r = prevOpen.apply(this, arguments);
    try {
      const m = getMatch(id), body = document.querySelector("#modal .sheet-body");
      // Beta privada: solo el organizador (admins) ve el Marcador IA y su seguimiento
      if (body && m && m.a && m.b && !result(m) && isAdm() && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        const live = m.status === "live" && m.ai && m.ai.st && !m.ai.st.done;
        let html = `<div class="ail-entry"><button class="btn ball" data-ai-open="${id}">🤖 Marcador IA <small>beta</small></button><span>La IA sigue la bola con la cámara y lleva el marcador. Tú confirmas cuando duda.</span></div>`;
        if (live) { const L = R.label(m.ai.st), srv = R.server(m.ai.st);
          html = `<div class="ail-watch"><b>🔴 En juego</b> ${esc(scoreText(m))} · juego ${esc(L.a)}–${esc(L.b)} · saca ${esc(nm(m[srv]))}${m.ai.st.serveN === 2 ? " (2.º saque)" : ""}</div>` + html; }
        body.insertAdjacentHTML("afterbegin", html);
      }
    } catch (e) { console.error(e); }
    return r;
  };
  window.TLCAiLive = { open, close };
})();
