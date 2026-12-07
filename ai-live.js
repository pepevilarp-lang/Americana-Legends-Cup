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
  // Trazos internos de la IA (pista, bola, botes): solo para desarrollo, con ?aidebug en la URL
  const DEBUG = /[?&#]aidebug/.test(location.href);
  let A = null;

  /* ---------- Estado compartido del partido ----------
     Un único marcador para todos los móviles: el que graba (con IA) y el del rival, que puede apuntar
     o corregir. Cada cambio se aplica con una transacción sobre el último estado guardado, así dos
     móviles a la vez no se pisan. `rev` sube con cada cambio; `prev` guarda los últimos estados para deshacer. */
  const MAX_PREV = 15, MAX_LOG = 300, LONG_MS = 8000;
  const RP = { w: 320, h: 180, keep: 16, speed: 0.6 };      // repeticiones: tamaño, segundos guardados, cámara lenta
  const aiLive = m => !!(m && m.ai && m.ai.st && !m.ai.st.done && m.status === "live");

  function step(ai, cmd, by) {
    const n = { ...ai, prev: [...(ai.prev || [])], log: [...(ai.log || [])] }, before = ai.st;
    if (cmd.k === "init") { n.st = cmd.st; n.prev = []; n.cho = null; }
    else if (cmd.k === "undo") {
      if (!n.prev.length) return null;
      n.st = JSON.parse(n.prev.pop());
      for (let j = n.log.length - 1; j >= 0; j--) if (n.log[j].final && !n.log[j].undone) { n.log[j] = { ...n.log[j], undone: true }; break; }
      if (n.cho > n.st.n) n.cho = null;
    } else if (cmd.k !== "log") {
      if (!before || before.done) return null;
      n.prev.push(JSON.stringify(before)); if (n.prev.length > MAX_PREV) n.prev.shift();
      n.st = cmd.k === "fault" ? R.fault(before) : cmd.k === "let" ? R.letServe(before) : R.point(before, cmd.w, { how: cmd.how || "" });
      if (n.st.near !== before.near && !n.st.done) n.cho = n.st.n;      // cambio de lado: momento de enseñar estadísticas
    }
    if (cmd.entry) { n.log.push({ ...cmd.entry, n: n.st.n, by: by || "" }); if (n.log.length > MAX_LOG) n.log = n.log.slice(-MAX_LOG); }
    n.v = 1; n.rev = (ai.rev || 0) + 1; n.at = Date.now();
    return n;
  }
  function docOf(cur, n, mid) {
    const m0 = getMatch(mid) || {};
    const d = { ...cur, ai: n, status: n.st.done ? "done" : "live", sets: R.toSets(n.st), updated: Date.now() };
    if (m0.playoff) { d.a = m0.a; d.b = m0.b; }
    return d;
  }
  async function commit(mid, cmd) {
    const by = (typeof S !== "undefined" && S.me) || "";
    const run = cur => {
      if (cmd.k === "init") { if (aiLive(cur)) return cur; return docOf(cur, step({ rev: (cur.ai && cur.ai.rev) || 0 }, cmd, by), mid); }
      if (!cur.ai || !cur.ai.st) return null;
      const n = step(cur.ai, cmd, by); return n ? docOf(cur, n, mid) : null;
    };
    if (Store.db && Store.db.runTransaction) {
      try {
        const ref = Store.db.collection("matches").doc(mid);
        const d = await Store.db.runTransaction(async t => {
          const snap = await t.get(ref), cur = snap.exists ? snap.data() : {}, d = run(cur);
          if (d && d !== cur) t.set(ref, d);
          return d;
        });
        if (d) { Store.matches[mid] = d; Store.bump(); }
        return d;
      } catch (e) { console.warn("Marcador: sin transacción, se guarda directo", e); }
    }
    const cur = Store.matches[mid] || {}, d = run(cur);
    if (d && d !== cur) await Store.setMatch(mid, d);
    return d;
  }
  /* Estadísticas que salen del marcador (no de la visión): fiables si los puntos están bien apuntados */
  function statsTable(st, m) {
    const a = st.stats.a, b = st.stats.b, faults = a.s1 > a.s1In || b.s1 > b.s1In || a.df || b.df;
    const pct = (x, y) => (y ? `${x}/${y} <i>${Math.round(100 * x / y)} %</i>` : "–");
    const rows = [["Puntos ganados", a.pts, b.pts], ["Con su saque", pct(a.srvWon, a.srvPts), pct(b.srvWon, b.srvPts)],
      ["Al resto", pct(a.rcvWon, b.srvPts), pct(b.rcvWon, a.srvPts)],
      ...(faults ? [["1.er saque dentro", pct(a.s1In, a.s1), pct(b.s1In, b.s1)], ["Dobles faltas", a.df, b.df]] : []),
      ["Mejor racha", a.bestStreak, b.bestStreak]];
    return `<table class="ail-st"><tr><th>${esc(nm(m.a))}</th><th></th><th>${esc(nm(m.b))}</th></tr>${rows.map(([l, x, y]) => `<tr><td>${x}</td><td>${l}</td><td>${y}</td></tr>`).join("")}</table>`;
  }

  const $ = s => A && A.el.querySelector(s);
  const pid = side => A.m[side];                       // "a"/"b" → id de jugador
  const nmS = side => nm(A.m[side]);

  /* ---------- Abrir / cerrar ---------- */
  function open(mid) {
    const m = getMatch(mid); if (!m || !m.a || !m.b) return;
    close();
    const el = document.createElement("div"); el.id = "ai-live"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Marcador IA");
    document.body.appendChild(el); document.body.classList.add("ai-on");
    A = { mid, m, el, step: "src", taps: [], debug: DEBUG, iaOn: true, i: 0, rally: null, pending: null, toastT: 0, rev: 0, buf: [] };
    const prev = aiLive(m) ? m.ai : null;
    if (prev) { A.st = prev.st; A.rev = prev.rev || 0; A.seenCho = prev.cho; A.resume = true; }
    drawStep();
  }
  function close() {
    if (!A) return;
    cancelAnimationFrame(A.raf); if (A.vfc && A.video && A.video.cancelVideoFrameCallback) A.video.cancelVideoFrameCallback(A.vfc);
    if (A.stream) A.stream.getTracks().forEach(t => t.stop());
    if (A.lock) A.lock.release().catch(() => {});
    if (A.url) URL.revokeObjectURL(A.url);
    clearInterval(A.syncT); clearTimeout(A.choT); if (A.rp) A.rp.stop = true;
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
        <div class="ail-frame"><canvas class="ail-cv" width="${WW}" height="${WH}"></canvas><div class="ail-sb"></div><div class="ail-prop" hidden></div><div class="ail-rp" hidden></div><div class="ail-cho" hidden></div></div>
        <div class="ail-bar">
          <div class="ail-status"></div>
          <div class="ail-pts">${["a", "b"].map(sd => `<button class="ail-pt" data-ail="pt" data-side="${sd}" style="--c:${col(m[sd])}"><img src="${IMG(m[sd])}" alt=""><span>Punto ${esc(nm(m[sd]))}</span></button>`).join("")}</div>
          <div class="ail-row small"><button data-ail="fault">Falta de saque</button><button data-ail="let">Let</button><button data-ail="undo">↩ Deshacer</button><button data-ail="replay">⟲ Repetición</button>
            <button data-ail="ia">${A.iaOn ? "⏸ Pausar IA" : "▶ Activar IA"}</button>${DEBUG ? `<button data-ail="debug">${A.debug ? "🙈 Ocultar trazos" : "👁 Trazos"}</button>` : ""}<label class="ail-imp">📥 Análisis de vídeo<input type="file" accept=".json,.jsonl,application/json" data-ail="import" hidden></label><button data-ail="end">Salir</button></div>
        </div></div>`;
      paintScore(); paintStatus(); return;
    }
    if (s === "end") {
      const LOG = ((Store.matches[A.mid] || {}).ai || {}).log || [];
      const ia = LOG.filter(x => x.pred), ok = ia.filter(x => x.final && x.pred.w === x.final.w && !x.undone);
      A.el.innerHTML = `<div class="ail-card"><small class="ail-k">Final</small><h2>${esc(nm(A.st.winner === "a" ? m.a : m.b))} gana ${esc(scoreText({ sets: R.toSets(A.st) }))}</h2>
        ${statsTable(A.st, m)}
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
    A.rc = document.createElement("canvas"); A.rc.width = RP.w; A.rc.height = RP.h; A.rcx = A.rc.getContext("2d");
    A.step = "live"; drawStep();
    commit(A.mid, { k: "init", st: A.st }).then(adopt);
    A.syncT = setInterval(pullRemote, 800);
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
    const i = A.i++, g = A.wctx, t = now(); g.drawImage(A.video, 0, 0, WW, WH);
    capture(i, t);
    const img = g.getImageData(0, 0, WW, WH);
    let p = null;
    if (A.iaOn) {
      const c = A.det.process(img); p = A.tr.push(i, c); const e = A.ev.push(p);
      const rl = A.rally;
      if (p) { if (!rl) A.rally = { start: i, last: i, ts: t, tl: t, seen: 0, events: [] }; A.rally.seen++; A.rally.last = i; A.rally.tl = t; }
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
    if (rl && rl.last - rl.start >= 15) A.lastRally = { ts: rl.ts, tl: rl.tl, at: Date.now() };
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
    if (A.rally && how !== "auto") {                     // punto apuntado a mano con el peloteo abierto: se cierra sin juzgarlo
      A.lastRally = { ts: A.rally.ts, tl: A.rally.tl, at: Date.now() }; A.rally = null; A.tr = new V.Tracker(); A.ev = new V.EventDetector(A.calib);
    }
    const cmd = dec.kind === "falta" || dec.kind === "falta?" ? { k: "fault" } : dec.kind === "let" ? { k: "let" } : { k: "pt", w: dec.w, how: dec.why || how };
    const pred = A.pending ? A.pending.pred : (how === "auto" ? dec : null);
    cmd.entry = { t: Date.now(), how, pred: pred && { w: pred.w || null, k: pred.kind, why: pred.why || "", c: pred.conf || "" },
      final: { w: dec.w || null, k: dec.kind }, ...(meta || (A.pending && A.pending.meta) || {}) };
    const loc = step({ st: A.st, rev: A.rev, cho: A.seenCho }, cmd);   // al instante aquí; luego se confirma en el marcador compartido
    if (!loc) return;
    const before = A.st; A.st = loc.st;
    A.pending = null; paintProp();
    if (A.queue && A.queue.length) setTimeout(nextQueued, 0);
    if (how === "auto") showToast(dec.kind === "falta" ? "Falta de saque" : "Punto para " + nmS(dec.w), true);
    if (navigator.vibrate) navigator.vibrate(dec.kind === "falta" ? 8 : 18);
    paintScore(true);
    A.busy = (A.busy || 0) + 1;
    commit(A.mid, cmd).then(d => { if (A) { A.busy--; adopt(d); } });
    afterPoint(before, loc);
  }
  /* Tras cada punto: repetición si fue largo; estadísticas en el cambio de lado */
  function afterPoint(before, n) {
    if (n.st.done) { A.step = "end"; return drawStep(); }
    const chg = n.cho === n.st.n && n.cho !== A.seenCho;
    if (chg) A.seenCho = n.cho;
    const rl = A.lastRally, ended = n.st.n > before.n;
    const long = ended && rl && Date.now() - rl.at < 20000 && rl.tl - rl.ts >= LONG_MS;
    if (long) { A.lastRally = null; replay(rl.ts, rl.tl, chg ? showChangeover : null); }
    else if (chg) showChangeover();
    else if (ended) hideChangeover();
  }
  function adopt(d) {
    if (!A || !d || !d.ai) return;
    A.rev = Math.max(A.rev, d.ai.rev || 0); A.st = d.ai.st; paintScore();
    if (A.st.done && A.step === "live") { A.step = "end"; drawStep(); }
  }
  /* Cambios hechos desde otro móvil (el del rival o quien apunte) */
  function pullRemote() {
    if (!A || A.step !== "live" || A.busy) return;
    const ai = (Store.matches[A.mid] || {}).ai;
    if (!ai || !ai.st || (ai.rev || 0) <= A.rev) return;
    const before = A.st; A.rev = ai.rev; A.st = ai.st; A.pending = null; paintProp(); paintScore(true);
    showToast("Marcador actualizado desde otro móvil");
    afterPoint(before, ai);
  }
  async function undo() {
    if (A.rp) A.rp.stop = true;
    A.busy = (A.busy || 0) + 1;
    const d = await commit(A.mid, { k: "undo" });
    if (!A) return; A.busy--;
    if (!d) { toast("No hay nada que deshacer"); return; }
    A.pending = null; paintProp(); A.rev = d.ai.rev; A.st = d.ai.st; A.seenCho = d.ai.cho; paintScore(); hideChangeover(); toast("Último punto deshecho");
  }

  /* ---------- Repeticiones (en el móvil que graba: el vídeo no sale de aquí) ---------- */
  function now() { return A.isFile ? A.video.currentTime * 1000 : performance.now(); }
  function capture(i, t) {
    if (i % 2 || A.encBusy || !A.rc) return;             // 15 imágenes por segundo, pequeñas y en JPEG (~3 MB en total)
    A.encBusy = true; A.rcx.drawImage(A.work, 0, 0, RP.w, RP.h);
    A.rc.toBlob(b => {
      if (!A) return; A.encBusy = false; if (!b) return;
      A.buf.push({ t, b }); while (A.buf.length && A.buf[0].t < t - RP.keep * 1000) A.buf.shift();
    }, "image/jpeg", 0.72);
  }
  async function replay(from, to, then) {
    const fr = A.buf.filter(f => f.t >= from - 1200 && f.t <= to + 900);
    const el = $(".ail-rp");
    if (fr.length < 8 || !el) { if (then) then(); return; }
    if (A.rp) A.rp.stop = true;
    const rp = A.rp = { stop: false };
    el.hidden = false; el.innerHTML = `<canvas width="${RP.w}" height="${RP.h}"></canvas><span class="ail-rp-k">⟲ Repetición</span><button data-ail="rp-x" aria-label="Cerrar repetición">×</button>`;
    const g = el.querySelector("canvas").getContext("2d");
    for (let k = 0; k < fr.length && !rp.stop; k++) {
      try { const bmp = await createImageBitmap(fr[k].b); g.drawImage(bmp, 0, 0, RP.w, RP.h); if (bmp.close) bmp.close(); } catch (_) {}
      const dt = k + 1 < fr.length ? fr[k + 1].t - fr[k].t : 66;
      await new Promise(r => setTimeout(r, Math.min(250, dt / RP.speed)));
    }
    if (!A) return;
    if (A.rp === rp) { A.rp = null; el.hidden = true; el.innerHTML = ""; }
    if (then) then();
  }

  /* ---------- Cambio de lado: cómo va el partido ---------- */
  function showChangeover() {
    const el = $(".ail-cho"); if (!el) return;
    el.hidden = false;
    el.innerHTML = `<small class="ail-k">🔄 Cambio de lado</small><b>${esc(scoreText({ sets: R.toSets(A.st) }))}</b>${statsTable(A.st, A.m)}<button class="btn ball" data-ail="cho-x">Seguir</button>`;
    clearTimeout(A.choT); A.choT = setTimeout(hideChangeover, 90000);
  }
  function hideChangeover() { const el = A && $(".ail-cho"); if (el) { el.hidden = true; el.innerHTML = ""; } }

  /* ---------- Pintar marcador y avisos ---------- */
  function paintScore(anim) {
    const el = $(".ail-sb"); if (!el) return; const st = A.st, L = R.label(st), sets = R.toSets(st), srv = R.server(st), pr = R.pressure(st);
    el.innerHTML = ["a", "b"].map(sd => `<div class="ail-sbr" style="--c:${col(A.m[sd])}">
      <img src="${IMG(A.m[sd])}" alt=""><b>${esc(nm(A.m[sd]))}</b><i class="ail-srv ${srv === sd ? "on" : ""}" title="Saca"></i>
      ${sets.map(s => `<span class="ail-set">${s[sd]}${s.tb ? `<sup>${s.tb[sd]}</sup>` : ""}</span>`).join("")}<span class="ail-gp ${anim ? "pop" : ""}">${L[sd]}</span></div>`).join("")
      + `<div class="ail-sbx">${st.serveN === 2 ? "<em>2.º saque</em>" : ""}${L.txt ? `<em>${L.txt}</em>` : ""}${pr ? `<em class="hot">Bola de ${pr.kind} · ${esc(nmS(pr.w))}</em>` : ""}</div>`;
  }
  function paintStatus() {
    const el = $(".ail-status"); if (!el) return;
    // solo el estado del partido: nada de lo que la IA calcula por dentro
    el.innerHTML = !A.iaOn ? `<span class="off">Marcador manual</span>` : A.pending ? `<span class="wait">Confirma el punto</span>` : "";
  }
  function paintProp() {
    const el = $(".ail-prop"); if (!el) return;
    paintStatus();
    if (!A.pending) { el.hidden = true; return; }
    const p = A.pending.pred;
    el.hidden = false;
    if (p.kind && p.kind.startsWith("falta")) {
      el.innerHTML = `<b>¿Falta de saque de ${esc(nmS(R.server(A.st)))}?</b>
        <div class="ail-row"><button class="btn ball" data-ail="ok-fault">Sí, falta</button><button class="btn ghost" data-ail="dismiss">No, siguió el punto</button></div>`;
    } else if (p.w && p.conf !== "baja") {
      el.innerHTML = `<b>¿Punto para ${esc(nmS(p.w))}?</b>
        <div class="ail-row"><button class="btn ball" data-ail="ok-pt">Sí</button><button class="btn ghost" data-ail="pt-fix" data-side="${R.O(p.w)}">No, para ${esc(nmS(R.O(p.w)))}</button><button class="btn ghost" data-ail="dismiss">Ignorar</button></div>`;
    } else {
      el.innerHTML = `<b>¿Quién ha ganado el punto?</b>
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
    toast("Vídeo cargado: te pregunto solo los puntos dudosos");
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
    if (k === "replay") { const rl = A.lastRally, t = A.buf.length ? A.buf[A.buf.length - 1].t : 0; return rl && Date.now() - rl.at < 60000 ? replay(rl.ts, rl.tl) : replay(t - 8000, t); }
    if (k === "rp-x") { if (A.rp) A.rp.stop = true; return; }
    if (k === "cho-x") return hideChangeover();
    if (k === "ia") { A.iaOn = !A.iaOn; A.rally = null; b.textContent = A.iaOn ? "⏸ Pausar IA" : "▶ Activar IA"; return paintStatus(); }
    if (k === "debug") { A.debug = !A.debug; b.textContent = A.debug ? "🙈 Ocultar trazos" : "👁 Ver lo que ve la IA"; return; }
    if (k === "ok-pt") return apply({ kind: "punto", w: A.pending.pred.w, why: A.pending.pred.why }, "confirmado");
    if (k === "ok-fault") return apply({ kind: "falta" }, A.pending && A.pending.pred.kind.startsWith("falta") ? "confirmado" : "corregido");
    if (k === "pt-fix") return apply({ kind: "punto", w: sd }, "corregido");
    if (k === "dismiss") { if (A.pending) commit(A.mid, { k: "log", entry: { t: Date.now(), how: "ignorado", pred: { w: A.pending.pred.w, k: A.pending.pred.kind, why: A.pending.pred.why, c: A.pending.pred.conf }, final: null, ...A.pending.meta } }); A.pending = null; paintProp(); return nextQueued(); }
    if (k === "end") { if (confirm("¿Salir del Marcador IA? El marcador queda guardado y puedes seguir luego.")) close(); }
  });

  /* ---------- En la ficha del partido ----------
     Todos ven el marcador en directo (solo el partido). Los dos jugadores, y el organizador, pueden
     apuntar o corregir desde su móvil. El botón del Marcador IA solo lo ve el organizador. */
  const isAdm = () => { try { return !!(typeof Store !== "undefined" && Store.isAdmin); } catch (e) { return false; } };
  const canScore = m => isAdm() || !!(typeof S !== "undefined" && S.me && (S.me === m.a || S.me === m.b));
  function remoteHTML(m) {
    const st = m.ai.st, L = R.label(st), sets = R.toSets(st), srv = R.server(st), pr = R.pressure(st), cho = m.ai.cho === st.n;
    const row = sd => `<div class="lv-r" style="--c:${col(m[sd])}"><img src="${IMG(m[sd])}" alt=""><b>${esc(nm(m[sd]))}</b><i class="lv-srv ${srv === sd ? "on" : ""}" title="Saca"></i>${sets.map(x => `<span class="lv-set">${x[sd]}${x.tb ? `<sup>${x.tb[sd]}</sup>` : ""}</span>`).join("")}<span class="lv-gp">${L[sd]}</span></div>`;
    const chips = [st.serveN === 2 ? "2.º saque" : "", L.txt, pr ? `Bola de ${pr.kind} · ${nm(m[pr.w])}` : ""].filter(Boolean);
    const last = st.last && st.last.w ? `Último punto: ${esc(nm(m[st.last.w]))}${st.last.df ? " (doble falta)" : ""}` : st.last && st.last.fault ? "Falta de primer saque" : "";
    const ed = canScore(m) ? `<div class="lv-pts">${["a", "b"].map(sd => `<button class="lv-pt" data-lv="pt" data-side="${sd}" style="--c:${col(m[sd])}">Punto ${esc(nm(m[sd]))}</button>`).join("")}</div>
      <div class="lv-row"><button data-lv="fault">Falta de saque</button><button data-lv="undo">↩ Deshacer</button></div>` : "";
    return `<div class="lv-head"><span class="livedot"></span> Marcador en directo</div>${row("a")}${row("b")}
      ${chips.length ? `<div class="lv-chips">${chips.map(c => `<em>${esc(c)}</em>`).join("")}</div>` : ""}
      ${cho ? `<div class="lv-cho">🔄 Cambio de lado · así va el partido</div>` : ""}${ed}${last ? `<p class="lv-last">${last}</p>` : ""}
      <details class="lv-stats"${cho ? " open" : ""}><summary>Estadísticas del partido</summary>${statsTable(st, m)}</details>`;
  }
  function mountRemote(id) {
    const body = document.querySelector("#modal .sheet-body"); if (!body) return;
    const m = getMatch(id); let box = body.querySelector(".lv");
    if (!aiLive(m)) { if (box) box.remove(); return; }
    body.querySelectorAll('[data-act="live"]').forEach(x => x.remove());     // el marcador manual por juegos no: este lo sustituye
    if (!box) { box = document.createElement("div"); box.className = "lv"; box.dataset.mid = id; body.insertAdjacentElement("afterbegin", box); }
    const key = `${m.ai.rev}|${canScore(m)}`;
    if (box.dataset.key === key) return;
    const wasOpen = !!box.querySelector("details[open]"), cho = m.ai.cho === m.ai.st.n;
    box.innerHTML = remoteHTML(m); box.dataset.key = key;
    if (wasOpen && !cho) { const d = box.querySelector("details"); if (d) d.open = true; }
  }
  let lvT = 0;
  const prevOpen = window.openMatch;
  window.openMatch = function (id) {
    const r = prevOpen.apply(this, arguments);
    try {
      const m = getMatch(id), body = document.querySelector("#modal .sheet-body");
      if (body && m) {
        if (m.a && m.b && !result(m) && isAdm() && navigator.mediaDevices && navigator.mediaDevices.getUserMedia)
          body.insertAdjacentHTML("afterbegin", `<div class="ail-entry"><button class="btn ball" data-ai-open="${id}">🤖 Marcador IA <small>beta</small></button><span>La IA sigue la bola con la cámara y lleva el marcador. Tú confirmas cuando duda.</span></div>`);
        mountRemote(id);
        clearInterval(lvT);
        lvT = setInterval(() => { if (!document.querySelector("#modal .sheet-body")) return clearInterval(lvT); mountRemote(id); }, 700);
      }
    } catch (e) { console.error(e); }
    return r;
  };
  // «Seguir marcador en directo» en un partido que lleva este marcador: abre la ficha con el marcador compartido
  const prevScorer = window.openScorer;
  if (prevScorer) window.openScorer = function (id) { if (aiLive(getMatch(id))) return window.openMatch(id); return prevScorer.apply(this, arguments); };
  document.addEventListener("click", async e => {
    const b = e.target.closest && e.target.closest("[data-lv]"); if (!b) return;
    const box = b.closest(".lv"), mid = box && box.dataset.mid, m = mid && getMatch(mid);
    if (!m || !aiLive(m) || !canScore(m) || box.classList.contains("busy")) return;
    const k = b.dataset.lv, sd = b.dataset.side;
    const cmd = k === "pt" ? { k: "pt", w: sd, how: "otro móvil", entry: { t: Date.now(), how: "manual", from: "otro móvil", final: { w: sd, k: "punto" } } }
      : k === "fault" ? { k: "fault", entry: { t: Date.now(), how: "manual", from: "otro móvil", final: { w: null, k: "falta" } } } : { k: "undo" };
    box.classList.add("busy");
    const d = await commit(mid, cmd);
    box.classList.remove("busy");
    if (!d) return toast(k === "undo" ? "No hay nada que deshacer" : "No se pudo apuntar. Revisa la conexión.");
    if (navigator.vibrate) navigator.vibrate(12);
    box.dataset.key = ""; mountRemote(mid);
  });
  window.TLCAiLive = { open, close };
})();
