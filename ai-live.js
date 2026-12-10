/* =====================================================================
   TLC · Cámara del partido: retransmitir, apuntar y (organizador) Marcador IA
   ---------------------------------------------------------------------
   Pasos: 1. cámara (o un vídeo grabado, para probar)
          2. calibración (solo con IA): 4–6 toques; luego se ajusta sola a las líneas
          3. quién está en el lado de la cámara y quién saca
          4. partido: botones de punto siempre a mano; la IA sigue la bola y
             propone cada punto (ALTA → se apunta sola, con Deshacer · MEDIA →
             pide confirmar · BAJA → pregunta)
   Oído (ai-audio.js, solo con IA): golpes por sonido (el punto sigue vivo aunque
   se pierda la bola) y lo que cantan los jugadores («quince–treinta», «fuera»,
   «segunda»…), reconocido dentro del móvil. Si vuelve a sacar desde el mismo
   lado, el primer saque fue falta.
   Repeticiones: APAGADAS en la primera versión (REPLAYS en tlc-score.js). Con true se
   guardan los últimos 16 s y se hace un clip por punto.
   El vídeo no sale del móvil salvo hacia los espectadores de TLC LIVE.
   Módulos: ai-rules.js (reglas) · ai-vision.js (visión) · tlc-score.js
   (marcador compartido) · tlc-stats.js (estadísticas) · tlc-live.js (directo).
   ===================================================================== */
(function () {
  "use strict";
  if (!window.TLCVision || !window.TLCRules || !window.TLCScore) return;
  const V = TLCVision, R = TLCRules, SC = TLCScore, AU = window.TLCAudio || null;
  const WW = 640, WH = 360, LOST_MS = 3500, LONG_MS = 8000, AUTO_CONF = "alta";   // LOST_MS: sin bola tanto tiempo = fin del punto (a media bola se pierde a menudo 1–2 s)
  const RP = { w: 426, h: 240, keep: 16000, every: 80, clipMax: 12000 };   // repeticiones: tamaño, ms guardados, ms entre imágenes, duración máxima
  const REPLAYS = !!SC.REPLAYS;                                           // interruptor único en tlc-score.js (primera versión: apagado, ni se guardan imágenes)
  const DEBUG = /[?&#]aidebug/.test(location.href);                       // trazos internos de la IA, solo para desarrollo
  let A = null;

  const $ = s => A && A.el.querySelector(s);
  const nmS = side => nm(A.m[side]);
  const team = () => !!(window.TLCLive && TLCLive.canCast && TLCLive.canCast());   // solo LIVE_TEAM (el organizador por sí solo no basta)
  const statsHTML = () => TLCStats.html(A.m, (Store.matches[A.mid] || {}).ai || { st: A.st });

  /* ---------- Abrir / cerrar ---------- */
  function open(mid, opt = {}) {
    const m = getMatch(mid); if (!m || !m.a || !m.b) return;
    if (!team()) return toast("La cámara y el Marcador IA están desactivados de momento. Para llevar el marcador usa el modo árbitro");
    const ai = opt.ai !== false;                          // equipo del directo: retransmitir y Marcador IA
    close();
    const el = document.createElement("div"); el.id = "ai-live"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", ai ? "Marcador IA" : "Retransmitir el partido");
    document.body.appendChild(el); document.body.classList.add("ai-on");
    A = { mid, m, el, ai, step: "src", taps: [], debug: DEBUG && ai, iaOn: ai, i: 0, rally: null, pending: null, rev: 0, busy: 0, buf: [], clips: [], lastPointT: null };
    if (SC.isLive(m)) { A.st = m.ai.st; A.rev = m.ai.rev || 0; A.seenCho = m.ai.cho; A.resume = true; }
    A.plBase = m.pl && m.pl.p ? m.pl.p : null;                // metros de sesiones anteriores de este partido
    if (!ai) { A.step = "ready"; A.checks = {}; drawStep(); startCam(); if (window.TLCLive && TLCLive.relay) TLCLive.relay().then(t => { if (A) { A.relay = t; paintChecks(); } }); return; }
    drawStep();
  }
  /* Guarda metros, velocidad y mapa de calor en el partido (campo propio «pl»), sumando lo de sesiones anteriores */
  function savePlayers() {
    if (!A || !A.pt || !window.TLCPlayers) return;
    const now = A.pt.perPlayer(), tot = Object.values(now).reduce((x, p) => x + p.dist, 0);
    if (tot - (A.plSaved || 0) < 1) return; A.plSaved = tot;
    const data = TLCPlayers.merge(A.plBase, now), mid = A.mid;
    SC.patch(mid, cur => ({ ...cur, pl: { v: 1, at: Date.now(), p: data } })).catch(e => console.warn("jugadores", e));
  }
  function close() {
    if (!A) return;
    savePlayers(); clearInterval(A.plT);
    cancelAnimationFrame(A.raf); if (A.vfc && A.video && A.video.cancelVideoFrameCallback) A.video.cancelVideoFrameCallback(A.vfc);
    clearInterval(A.syncT); clearInterval(A.hudT); clearInterval(A.chkT); clearTimeout(A.choT); if (A.calibWorker) A.calibWorker.terminate(); clearTimeout(A.toastT); clearTimeout(A.cueT);
    if (A.rp) A.rp.close(true);
    if (A.bc) A.bc.stop();
    if (A.stream) A.stream.getTracks().forEach(t => t.stop());
    if (A.audio) A.audio.stop();
    if (A.mic) A.mic.getTracks().forEach(t => t.stop());
    if (A.lock) A.lock.release().catch(() => {});
    if (A.url) URL.revokeObjectURL(A.url);
    if (A.video) A.video.remove();
    A.el.remove(); document.body.classList.remove("ai-on"); A = null;
  }

  /* ---------- Pantallas ---------- */
  function drawStep() {
    const s = A.step, m = A.m;
    if (s === "ready") {
      A.el.innerHTML = `<div class="tc">
        <header class="tc-top"><button class="ail-x" data-ail="close" aria-label="Cerrar">×</button><b>TLC CAMERA</b><span class="tc-badge">PREPARANDO</span></header>
        <div class="tc-prev"><canvas class="ail-cv" width="${WW}" height="${WH}"></canvas><div class="tc-cam"></div></div>
        <h2 class="tc-h">Ready to play?</h2>
        <p class="tc-sub">${esc(nm(m.a))} <em>vs</em> ${esc(nm(m.b))} · Coloca el móvil, encuadra la pista y deja que TLC se encargue del resto.</p>
        ${A.resume ? `<div class="ail-note ok">Hay un partido a medias (${esc(scoreText({ sets: R.toSets(A.st) }))}). Seguirá desde ahí.</div>` : ""}
        <button class="tc-go" data-ail="golive" disabled>START LIVE MATCH</button>
        <div class="tc-foot"><span class="tc-camst">Abriendo la cámara…</span><span>Marcador: tú y los jugadores</span></div>
        <div class="tc-chk"><b>Comprobaciones automáticas</b><ul></ul></div>
        <p class="tc-note">Móvil quieto en la valla o en un trípode, detrás del fondo y lo más alto posible. Enchúfalo si puedes. Mantén TLC abierta y la pantalla encendida: si cambias de app, el directo se para.</p>
      </div>`;
      paintChecks(); return;
    }
    if (s === "src") {
      A.el.innerHTML = `<div class="ail-card">
        <button class="ail-x" data-ail="close" aria-label="Cerrar">×</button>
        <small class="ail-k">${A.ai ? "Marcador IA · beta" : "TLC LIVE · retransmisión"}</small><h2>${esc(nm(m.a))} <em>vs</em> ${esc(nm(m.b))}</h2>
        ${A.resume ? `<div class="ail-note ok">Hay un partido a medias (${esc(scoreText({ sets: R.toSets(A.st) }))}). Seguirá desde ahí.</div>` : ""}
        <ol class="ail-steps"><li><b>Móvil quieto</b> en la valla o en un trípode, detrás del fondo, lo más alto posible y en horizontal.</li>
          <li><b>Que se vea la pista entera</b>, con las dos esquinas de individuales de tu lado.</li><li><b>Enchúfalo</b> si puedes: emitir gasta batería.</li></ol>
        <p class="ail-honest">${A.ai ? "La IA aún está aprendiendo: <b>propone</b> cada punto y solo lo apunta sola cuando está muy segura. Tú puedes corregir siempre. " : ""}Los jugadores de la liga podrán verlo en directo desde la app (hasta ${window.TLCLive ? TLCLive.MAX_VIEWERS : 6} a la vez). El vídeo va de tu móvil al suyo y no se guarda en ningún servidor.</p>
        <button class="btn ball ail-big" data-ail="cam">📷 Empezar con la cámara</button>
        ${A.ai ? `<label class="btn ghost ail-big">🎞️ Probar con un vídeo grabado<input type="file" accept="video/*" data-ail="file" hidden></label>` : ""}
      </div>`;
      return;
    }
    if (s === "calib") {
      if (A.auto === undefined) return autoFind();
      if (A.auto === "busy") {
        A.el.innerHTML = `<div class="ail-stage"><div class="ail-frame"><canvas class="ail-cv" width="${WW}" height="${WH}"></canvas></div>
          <div class="ail-bar"><div class="ail-calib-t"><small>Calibración automática</small><b>Buscando la pista… deja el móvil quieto</b></div>
          <div class="ail-row"><button class="btn ghost" data-ail="manual">Marcarla yo</button></div></div></div>`;
        drawCalib(); return;
      }
      const c = V.CALIB[A.taps.length], got = A.taps.filter(Boolean).length, cal = A.calib;
      const msg = c ? `<small>${A.auto === "fail" && !A.taps.length ? "No la he encontrado sola · " : ""}Calibración · punto ${A.taps.length + 1} de ${V.CALIB.length} · ${got} marcados (mínimo 4)</small><b>Toca: ${esc(c.txt)}</b>${miniCourt(c.m)}`
        : cal && cal.auto ? `<small>Calibración automática · ${Math.round(cal.cover * 100)} % de las líneas encaja</small><b>¿Encajan las líneas verdes con la pista?</b>`
        : cal ? `<small>Calibración${cal.refined ? ` · ajustada a las líneas (${Math.round(cal.support * 100)} % de línea visible)` : ""}</small><b>¿Encajan las líneas verdes con la pista?</b>`
        : `<small>Calibración</small><b>No encaja: hacen falta 4 puntos bien marcados y no todos en la misma línea. Repite.</b>`;
      A.el.innerHTML = `<div class="ail-stage"><div class="ail-frame"><canvas class="ail-cv" width="${WW}" height="${WH}"></canvas></div>
        <div class="ail-bar"><div class="ail-calib-t">${msg}</div>
          <div class="ail-row">${A.taps.length ? `<button class="btn ghost" data-ail="redo">${cal && cal.auto ? "No, la marco yo" : "Repetir"}</button>` : `<button class="btn ghost" data-ail="close">Cancelar</button>`}
          ${c ? `<button class="btn ghost" data-ail="skip">No se ve, saltar</button>` : ""}
          ${!c && cal ? `<button class="btn ball" data-ail="calib-ok">Sí, encaja</button>` : ""}</div></div></div>`;
      drawCalib(); return;
    }
    if (s === "setup") {
      const face = (side, attr, on) => `<button class="ail-face ${on ? "on" : ""}" data-ail="${attr}" data-side="${side}" style="--c:${col(m[side])}"><img src="${IMG(m[side])}" alt=""><span>${esc(nm(m[side]))}</span></button>`;
      A.el.innerHTML = `<div class="ail-card"><small class="ail-k">Antes de empezar</small><h2>¿Quién está en el lado de la cámara?</h2>
        <div class="ail-faces">${face("a", "near", A.near === "a")}${face("b", "near", A.near === "b")}</div>
        <h2>¿Quién saca ahora?</h2><div class="ail-faces">${face("a", "first", A.first === "a")}${face("b", "first", A.first === "b")}</div>
        ${scoreHTML(m)}
        <button class="btn ball ail-big" data-ail="start" ${A.near && A.first && !scoreErr() ? "" : "disabled"}>${A.resume ? "Seguir el partido" : "Empezar"}</button></div>`;
      return;
    }
    if (s === "live") {
      A.el.innerHTML = `<div class="ail-stage live">
        <div class="ail-frame"><canvas class="ail-cv" width="${WW}" height="${WH}"></canvas><div class="ail-sb"></div><div class="tc-hud"></div><div class="ail-onair" hidden></div><div class="ail-prop" hidden></div><div class="ail-rp" hidden></div><div class="ail-cho" hidden></div></div>
        <div class="ail-bar">
          <div class="ail-status"></div>
          <div class="ail-pts">${["a", "b"].map(sd => `<button class="ail-pt" data-ail="pt" data-side="${sd}" style="--c:${col(m[sd])}"><img src="${IMG(m[sd])}" alt=""><span>Punto ${esc(nm(m[sd]))}</span></button>`).join("")}</div>
          <div class="ail-row small"><button data-ail="fault">Falta de saque</button><button data-ail="let">Let</button><button data-ail="undo">↩ Deshacer</button>${REPLAYS ? `<button data-ail="replay">⟲ Repetición</button>` : ""}
            ${A.ai ? `<button data-ail="ia">${A.iaOn ? "⏸ Pausar IA" : "▶ Activar IA"}</button>${DEBUG ? `<button data-ail="debug">${A.debug ? "🙈 Ocultar trazos" : "👁 Trazos"}</button>` : ""}<label class="ail-imp">📥 Análisis de vídeo<input type="file" accept=".json,.jsonl,application/json" data-ail="import" hidden></label>` : ""}<button data-ail="end">Salir</button></div>
        </div></div>`;
      paintScore(); paintStatus(); return;
    }
    if (s === "end") {
      const LOG = ((Store.matches[A.mid] || {}).ai || {}).log || [];
      const ia = LOG.filter(x => x.pred && !x.undone), ok = ia.filter(x => x.final && x.pred.w === x.final.w && x.pred.k === x.final.k);
      A.el.innerHTML = `<div class="ail-card wide"><small class="ail-k">Final</small><h2>${esc(nm(A.st.winner === "a" ? m.a : m.b))} gana ${esc(scoreText({ sets: R.toSets(A.st) }))}</h2>
        ${statsHTML()}
        ${A.ai ? `<p class="ail-honest">La IA propuso ${ia.length} de ${A.st.n} puntos y acertó ${ok.length}. ${ia.length ? "" : "Con tan pocos datos aún no puede valorarse."} Todo queda guardado para medirla y mejorarla.</p>` : ""}
        <button class="btn ball ail-big" data-ail="close">Cerrar</button></div>`;
    }
  }

  /* ---------- Fuente de vídeo ---------- */
  async function startCam() {
    try {
      A.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
    } catch (e) {
      if (A && A.step === "ready") { A.camErr = true; paintChecks(); }
      toast("No hay permiso para la cámara. Actívalo en los ajustes del navegador."); return;
    }
    A.camErr = false; watchCam(A.stream);
    keepAwake();
    useVideo(v => { v.srcObject = A.stream; });
  }
  /* Una llamada, Siri o el centro de control paran la cámara. Se avisa y se reanuda con un toque,
     sin cortar el directo: la imagen nueva sustituye a la vieja en cada espectador. */
  function watchCam(stream) {
    const t = stream.getVideoTracks()[0]; if (!t) return;
    t.addEventListener("ended", () => { if (A && A.stream === stream) camLost(); });
  }
  function camLost() {
    if (!A || A.isFile || A.lostCam) return; A.lostCam = true;
    const f = $(".ail-frame") || $(".tc-prev"); if (!f) return;
    const d = document.createElement("div"); d.className = "tc-lost";
    d.innerHTML = `<b>La cámara se ha parado</b><span>Pasa con las llamadas o al salir de TLC. El partido sigue guardado.</span><button class="tc-go" data-ail="recam">📷 Reanudar cámara</button>`;
    f.appendChild(d);
  }
  async function reCam() {
    try {
      const ns = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
      if (!A) { ns.getTracks().forEach(t => t.stop()); return; }
      const old = A.stream; A.stream = ns; A.lostCam = false; watchCam(ns);
      if (old) old.getTracks().forEach(t => t.stop());
      A.video.srcObject = ns; A.video.play().catch(() => {});
      if (A.bc && A.bc.replace) A.bc.replace(ns);
      A.el.querySelectorAll(".tc-lost").forEach(x => x.remove()); keepAwake();
    } catch (e) { toast("No se ha podido abrir la cámara. Toca otra vez."); }
  }
  /* Pantalla siempre encendida mientras graba: si se bloquea, el móvil deja de atender a los que miran el directo.
     El navegador suelta el bloqueo cada vez que la app pasa a segundo plano: se vuelve a pedir al volver. */
  async function keepAwake() { try { if (A && !A.isFile && navigator.wakeLock && (!A.lock || A.lock.released)) A.lock = await navigator.wakeLock.request("screen"); } catch (_) {} }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !A || !A.stream) return;
    keepAwake();
    const t = A.stream.getVideoTracks()[0]; if (t && t.readyState === "ended") camLost();
  });
  function startFile(f) { A.url = URL.createObjectURL(f); A.isFile = true; A.file = f; useVideo(v => { v.src = A.url; v.loop = false; }); }
  function useVideo(set) {
    const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.setAttribute("playsinline", ""); v.className = "ail-src"; set(v);
    document.body.appendChild(v);                         // en iPhone el vídeo tiene que estar en la página para decodificarse
    A.video = v; A.work = document.createElement("canvas"); A.work.width = WW; A.work.height = WH; A.wctx = A.work.getContext("2d", { willReadFrequently: true });
    v.addEventListener("loadeddata", () => {
      if (A.step === "ready") return readyLoop();
      if (!A.ai) { toSetup(); return; }
      A.step = "calib"; drawStep(); if (A.isFile) { v.pause(); v.currentTime = 0.3; }
    }, { once: true });
    v.play().catch(() => {});
  }

  /* ---------- TLC Camera: vista previa y comprobaciones automáticas ----------
     Todo con una imagen de 64×36 cada 0,6 s: no gasta batería ni calienta el móvil.
     Avisan, no bloquean: START LIVE siempre se puede pulsar. */
  function readyLoop() {
    const cv = $(".ail-cv"); if (!cv) return; const g = cv.getContext("2d");
    const paint = () => { if (!A || A.step !== "ready") return; if (A.video.readyState >= 2) g.drawImage(A.video, 0, 0, WW, WH); A.raf = requestAnimationFrame(paint); };
    paint();
    const sm = document.createElement("canvas"); sm.width = 64; sm.height = 36; const sx = sm.getContext("2d", { willReadFrequently: true });
    A.still = []; clearInterval(A.chkT);
    A.chkT = setInterval(() => {
      if (!A || A.step !== "ready" || A.video.readyState < 2) return;
      sx.drawImage(A.video, 0, 0, 64, 36); A.checks = measure(sx.getImageData(0, 0, 64, 36).data, A.video); paintChecks();
    }, 600);
    const go = $(".tc-go"); if (go) go.disabled = false;
  }
  function measure(d, v) {
    const n = 64 * 36, Y = new Float32Array(n); let sum = 0, clip = 0, court = 0, low = 0;
    for (let i = 0; i < n; i++) {
      const r = d[i * 4], gg = d[i * 4 + 1], b = d[i * 4 + 2], y = 0.299 * r + 0.587 * gg + 0.114 * b; Y[i] = y; sum += y; if (y > 245) clip++;
      if (i >= n / 3) {                                            // pista: los 2/3 de abajo con color de tierra batida, dura azul o verde
        low++; const [h, s2, v2] = hsv3(r, gg, b);
        if (s2 > 0.22 && v2 > 0.2 && ((h >= 5 && h <= 40) || (h >= 85 && h <= 165) || (h >= 185 && h <= 245))) court++;
      }
    }
    const mean = sum / n;
    // quieto: diferencia con la imagen anterior por bloques; la mediana ignora a los jugadores que se mueven
    let move = 0;
    if (A.prevY) { const bl = []; for (let by = 0; by < 36; by += 9) for (let bx = 0; bx < 64; bx += 8) { let s3 = 0; for (let y = by; y < by + 9; y++) for (let x = bx; x < bx + 8; x++) s3 += Math.abs(Y[y * 64 + x] - A.prevY[y * 64 + x]); bl.push(s3 / 72); } bl.sort((a, b) => a - b); move = bl[bl.length >> 1]; }
    A.prevY = Y; A.still.push(move); if (A.still.length > 4) A.still.shift();
    const steady = A.still.length >= 3 && Math.max(...A.still.slice(1)) < 7;
    return {
      land: v.videoWidth >= v.videoHeight && (screen.orientation ? !String(screen.orientation.type).startsWith("portrait") : innerWidth >= innerHeight),
      steady, light: mean > 45 && mean < 215 && clip / n < 0.25, dark: mean <= 45, court: court / low > 0.28,
    };
  }
  function hsv3(r, g, b) { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let h = 0; if (d) h = mx === r ? 60 * (((g - b) / d) % 6) : mx === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4); if (h < 0) h += 360; return [h, mx ? d / mx : 0, mx]; }
  function paintChecks() {
    const ul = $(".tc-chk ul"); if (!ul) return;
    const c = A.checks || {}, cam = !A.camErr && A.video && A.video.readyState >= 2, online = navigator.onLine;
    // estado: true = OK · false = revisar · null = midiendo · "wifi" = funciona, mejor con wifi
    const row = (txt, ok, hint) => {
      const cls = ok === true ? "ok" : ok === null ? "wait" : "warn", lab = ok === true ? "OK" : ok === null ? "…" : ok === "wifi" ? "WIFI" : "REVISA";
      return `<li><span>${txt}${ok !== true && ok !== null && hint ? `<small>${hint}</small>` : ""}</span><em class="${cls}">${lab}</em></li>`;
    };
    const v = x => !cam ? null : !!x;
    ul.innerHTML = row("Cámara", A.camErr ? false : cam ? true : null, "Sin permiso: actívalo en Ajustes › Safari › Cámara y vuelve a abrir.")
      + row("Móvil en horizontal", v(c.land), "Gíralo: la pista se ve entera en horizontal.")
      + row("Móvil quieto", v(c.steady), "Apóyalo en la valla o en un trípode.")
      + row("Pista visible", v(c.court), "Encuadra la pista entera, con tu fondo abajo.")
      + row("Iluminación", v(c.light), c.dark ? "Poca luz: el vídeo se verá oscuro." : "Contraluz o sol directo: cambia el ángulo.")
      + row("Conexión", !online ? false : A.relay === undefined ? null : A.relay ? true : "wifi",
        !online ? "Sin internet." : "Con datos móviles puede que algunos no lo vean: mejor con el wifi del club.");
    const ready = cam && c.land && c.steady && c.court && c.light;
    const bd = $(".tc-badge"); if (bd) { bd.textContent = A.camErr ? "SIN CÁMARA" : ready ? "READY" : "PREPARANDO"; bd.classList.toggle("on", !!ready); }
    const st = $(".tc-camst"); if (st) st.textContent = A.camErr ? "Cámara sin permiso" : cam ? "Cámara lista" : "Abriendo la cámara…";
    const cm = $(".tc-cam"); if (cm) cm.innerHTML = A.camErr ? `<button class="tc-go" data-ail="cam">📷 Activar cámara</button>` : "";
  }

  /* ---------- Calibración ---------- */
  /* Calibración sin toques: se busca la pista en un fotograma (en segundo plano) y se comprueba en otro un
     segundo después (la cámara tiene que estar quieta). Si no sale, se pasa a los toques de siempre. */
  /* Mini pista vista desde arriba (tu fondo abajo) con el punto que hay que tocar */
  function miniCourt([X, Y]) {
    const { W_D: D, W_S: Si, AL: A2, SB: B, LEN: L } = V, k = 3.2, P = (x, y) => `${(x + 1) * k},${(L + 1 - y) * k}`;
    const ln = (x1, y1, x2, y2) => `<line x1="${P(x1, y1).split(",")[0]}" y1="${P(x1, y1).split(",")[1]}" x2="${P(x2, y2).split(",")[0]}" y2="${P(x2, y2).split(",")[1]}"/>`;
    const [cx, cy] = P(X, Y).split(",");
    return `<svg class="ail-mini" viewBox="0 0 ${(D + 2) * k} ${(L + 2) * k}" aria-hidden="true"><rect x="${k}" y="${k}" width="${D * k}" height="${L * k}" fill="#b85a30"/>
      <g stroke="#fff" stroke-width="1.1">${ln(0, 0, D, 0)}${ln(0, L, D, L)}${ln(0, 0, 0, L)}${ln(D, 0, D, L)}${ln(A2, 0, A2, L)}${ln(A2 + Si, 0, A2 + Si, L)}${ln(A2, B, A2 + Si, B)}${ln(A2, L - B, A2 + Si, L - B)}${ln(D / 2, B, D / 2, L - B)}</g>
      <line x1="${k * 0.3}" y1="${P(0, L / 2).split(",")[1]}" x2="${(D + 1.7) * k}" y2="${P(0, L / 2).split(",")[1]}" stroke="#0b1a3f" stroke-width="1.6"/>
      <circle cx="${cx}" cy="${cy}" r="5.5" fill="#E3FF3B" stroke="#0b1a3f" stroke-width="1.5"><animate attributeName="r" values="4.5;7;4.5" dur="1.2s" repeatCount="indefinite"/></circle></svg>`;
  }
  function autoFind() {
    A.auto = "busy"; drawStep();
    const id = (A.autoId = (A.autoId || 0) + 1), done = c => {
      if (!A || A.autoId !== id || A.auto !== "busy") return;
      if (!c) { A.auto = "fail"; A.taps = []; A.calib = null; return drawStep(); }
      setTimeout(() => {                                     // ¿sigue encajando un segundo después?
        if (!A || A.autoId !== id || A.auto !== "busy") return;
        const ok = A.isFile || V.checkCalib(c, grab());
        if (!ok) { A.auto = "fail"; A.taps = []; A.calib = null; return drawStep(); }
        A.auto = "ok"; A.calib = c; A.taps = V.CALIB.map(() => null); drawStep();
      }, 1000);
    };
    setTimeout(() => {                                       // la cámara tarda un poco en ajustar la luz
      if (!A || A.autoId !== id) return;
      const img = grab();
      try {
        const w = new Worker("ai-calib-worker.js"); A.calibWorker = w;
        w.onmessage = e => { w.terminate(); done(e.data); };
        w.onerror = () => { w.terminate(); done(V.autoCalib(img)); };
        w.postMessage({ data: img.data, width: img.width, height: img.height });
      } catch (_) { done(V.autoCalib(img)); }
    }, A.isFile ? 200 : 900);
  }
  function grab() { A.wctx.drawImage(A.video, 0, 0, WW, WH); return A.wctx.getImageData(0, 0, WW, WH); }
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
      if (A.taps.length >= V.CALIB.length || A.auto === "busy") return;
      const r = cv.getBoundingClientRect();
      A.taps.push([(e.clientX - r.left) * WW / r.width, (e.clientY - r.top) * WH / r.height]); if (navigator.vibrate) navigator.vibrate(8);
      afterTap();
    };
  }
  function afterTap() {
    if (A.taps.length >= V.CALIB.length) {
      const c = V.calibrate(A.taps);
      // los dedos fallan unos píxeles: se ajusta la calibración a las líneas blancas de verdad
      A.calib = c ? (V.refineCalib(c, grab()) || c) : null;
    }
    drawStep();
  }
  function drawCourt(g, color, w) {
    const Hi = A.calib.Hi; g.strokeStyle = color; g.lineWidth = w; g.beginPath();
    V.courtLines().forEach(([p, q]) => { const a = V.apply(Hi, p[0], p[1]), b = V.apply(Hi, q[0], q[1]); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); });
    g.stroke();
  }

  /* ---------- Marcador de salida: quien emite lo pone al día antes de empezar ---------- */
  const PL = ["0", "15", "30", "40", "AD"];
  function toSetup() {
    const st = A.resume && A.st;
    if (st) { A.near = st.near; A.first = R.server(st); }
    A.sc = st ? { ns: st.sets.length, sets: [0, 1].map(i => ({ ...(st.sets[i] || { a: 0, b: 0 }) })), cur: { ...st.cur }, game: { ...st.game } }
              : { ns: 0, sets: [{ a: 0, b: 0 }, { a: 0, b: 0 }], cur: { a: 0, b: 0 }, game: { a: 0, b: 0 } };
    A.step = "setup"; drawStep();
  }
  const scMode = () => { const w = A.sc.sets.slice(0, A.sc.ns).reduce((o, x) => (o[x.a > x.b ? "a" : "b"]++, o), { a: 0, b: 0 });
    return A.sc.ns === 2 && w.a === 1 && w.b === 1 ? "stb" : A.sc.cur.a === 6 && A.sc.cur.b === 6 ? "tb" : "game"; };
  function scStep(f, side, d) {
    const [k, i] = f.split("."), o = k === "sets" ? A.sc.sets[+i] : A.sc[k];
    const max = k === "game" ? (scMode() === "game" ? 4 : 30) : 7;
    o[side] = Math.max(0, Math.min(max, o[side] + d));
  }
  const scTo = () => ({ sets: A.sc.sets.slice(0, A.sc.ns), cur: scMode() === "stb" ? { a: 0, b: 0 } : A.sc.cur, game: A.sc.game, server: A.first, near: A.near });
  const scZero = () => A.sc.ns === 0 && !A.sc.cur.a && !A.sc.cur.b && !A.sc.game.a && !A.sc.game.b;
  function scoreErr() {
    if (!A.sc || !A.near || !A.first) return "";
    try { R.edit(R.create({ first: A.first, near: A.near }), scTo()); return ""; } catch (e) { return e.message; }
  }
  function scoreHTML(m) {
    const sc = A.sc, md = scMode();
    const val = (f, side, v) => f === "game" && md === "game" ? PL[v] : v;
    const row = (lbl, f, o) => `<div class="ail-sc-row"><span class="ail-sc-l">${lbl}</span>${["a", "b"].map(sd =>
      `<span class="ail-sc-n" style="--c:${col(m[sd])}"><button data-ail="sc-dn" data-f="${f}" data-side="${sd}" aria-label="Menos">−</button><b>${val(f, sd, o[sd])}</b><button data-ail="sc-up" data-f="${f}" data-side="${sd}" aria-label="Más">+</button></span>`).join("")}</div>`;
    const err = scoreErr();
    return `<h2>¿Cómo va el partido?</h2>
      <div class="ail-sc">
        <div class="ail-sc-row ail-sc-h"><span></span><span>${esc(nm(m.a))}</span><span>${esc(nm(m.b))}</span></div>
        <div class="ail-sc-ns"><span>Sets acabados</span>${[0, 1, 2].map(n => `<button data-ail="sc-ns" data-v="${n}" class="${sc.ns === n ? "on" : ""}">${n}</button>`).join("")}</div>
        ${sc.ns >= 1 ? row("1.er set", "sets.0", sc.sets[0]) : ""}${sc.ns >= 2 ? row("2.º set", "sets.1", sc.sets[1]) : ""}
        ${md === "stb" ? "" : row("Juegos del set", "cur", sc.cur)}
        ${row(md === "stb" ? "Super tie-break" : md === "tb" ? "Tie-break" : "Puntos del juego", "game", sc.game)}
        <p class="ail-sc-msg ${err ? "bad" : ""}">${err ? esc(err) : scZero() ? "Empieza 0-0. Si ya se está jugando, ponlo al día." : "Se empieza desde aquí. No toca el resultado guardado."}</p>
      </div>`;
  }

  /* ---------- Partido ---------- */
  function startMatch() {
    if (A.sc && scoreErr()) return toast(scoreErr());
    let init = !A.resume;
    if (A.resume && A.sc) {                                   // ya se llevaba: solo se corrige si se ha cambiado algo
      const to = scTo(), st = A.st, same = JSON.stringify([st.sets, st.mode === "stb" ? { a: 0, b: 0 } : st.cur, st.game, st.near, R.server(st)]) === JSON.stringify([to.sets, to.cur, to.game, to.near, to.server]);
      if (!same) { A.st = R.edit(st, to); send({ k: "edit", to, entry: { t: Date.now(), how: "corregido", from: "emisor", by: (typeof S !== "undefined" && S.me) || "", final: { k: "edit" } } }); }
    } else if (!A.st) { A.st = R.create({ first: A.first, near: A.near }); if (A.sc && !scZero()) A.st = R.edit(A.st, scTo()); }
    A.iaOn = A.iaOn && !!A.calib; resetVision();
    if (REPLAYS) { A.rc = document.createElement("canvas"); A.rc.width = RP.w; A.rc.height = RP.h; A.rcx = A.rc.getContext("2d"); }
    A.step = "live"; drawStep();
    if (init) send({ k: "init", st: A.st });
    A.syncT = setInterval(pullRemote, 800);
    startBroadcast();
    A.liveT0 = Date.now(); clearInterval(A.hudT); A.hudT = setInterval(paintHud, 1000); paintHud();
    if (A.isFile) { A.video.currentTime = 0; A.video.play().catch(() => {}); }
    if (A.iaOn) startAudio();
    loop();
  }

  /* ---------- Oído: golpes y lo que se canta ---------- */
  async function startAudio() {
    if (!AU || !AU.listen || A.audio) return;
    const words = sd => String(nm(A.m[sd]) || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\s+/).filter(w => w.length > 2);
    let src;
    A.hitQ = []; A.cueQ = []; A.lastHit = -1e9;
    try {
      if (A.isFile) { const AC = window.AudioContext || window.webkitAudioContext, ac = new AC(); src = await ac.decodeAudioData(await A.file.arrayBuffer()); ac.close(); }
      else src = A.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch (_) { A.voice = A.isFile ? "el vídeo no tiene sonido" : "sin micrófono"; paintStatus(); return; }
    if (!A) return;
    A.audio = await AU.listen(src, { now, names: { a: words("a"), b: words("b") },
      onHit: h => A && A.hitQ.push(h.t),
      onCall: c => { if (A) { A.cueQ.push(c); A.cueQ.sort((p, q) => p.t - q.t); } },
      onStatus: v => { if (A) { A.voice = v; paintStatus(); } } });
  }
  /* Lo oído se usa cuando «llega» su momento (en un vídeo de prueba se analiza todo el audio al principio) */
  function hear(t) {
    if (!A.hitQ) return;
    while (A.hitQ.length && A.hitQ[0] <= t) { A.lastHit = A.hitQ.shift(); if (A.rally) A.rally.hits = (A.rally.hits || 0) + 1; }
    while (A.cueQ.length && A.cueQ[0].t <= t) onCue(A.cueQ.shift());
  }
  /* Los dos reconocedores (castellano y catalán) contestan casi a la vez: se junta lo oído en 1,2 s y se decide una vez */
  function onCue(c) {
    A.heard = c.text; A.heardT = now(); paintStatus();
    (A.cueBuf = A.cueBuf || []).push(c);
    clearTimeout(A.cueT); A.cueT = setTimeout(() => { if (A) { const l = A.cueBuf; A.cueBuf = []; onCues(l); } }, 1200);
  }
  function onCues(list) {
    if (A.st.done || !list.length) return;
    (A.cues = A.cues || []).push(...list); if (A.cues.length > 16) A.cues.splice(0, A.cues.length - 16);
    const P = A.pending;
    if (P && P.base) {                                     // hay un punto pendiente: lo oído puede decidirlo
      P.cues.push(...list); P.pred = AU.combine(P.base, P.cues, { before: A.st, hitter: P.hitter, sameHalf: P.sameHalf });
      return decide();
    }
    if (P || A.rally) return;                              // en pleno punto: se usará al cerrarlo
    const fresh = list.filter(c => !AU.sameAsNow(A.st, c));   // repetir el marcador que ya está no es un punto nuevo
    if (!fresh.length) return;
    const pred = AU.combine({}, fresh, { before: A.st });
    if (pred.w || pred.kind === "falta") { A.pending = { base: {}, cues: fresh, pred, meta: { from: "voz" } }; return decide(); }
    const c = fresh.find(x => AU.isScore(x) && A.lastPt && AU.whoByCall(A.lastPt.before, x) === R.O(A.lastPt.w));
    if (c) showToast(`Han cantado «${c.text}»: no cuadra con el último punto`, true);
  }
  /* Con lo que haya: ALTA → se apunta solo (con Deshacer) · si no, se pregunta */
  function decide() {
    const P = A.pending; if (!P) return;
    const p = P.pred;
    if (p.conf === AUTO_CONF && (p.kind === "falta" || p.kind === "let" || p.w)) return apply(p, "auto", P.meta);
    paintProp();
  }
  /* Saque visto: ¿desde qué mitad? Si el mismo jugador vuelve a sacar desde la misma mitad, el primero fue falta */
  function serveSeen(e) {
    const rl = A.rally; if (!rl || rl.srv || e.kind !== "golpe") return;
    const st = A.st, srvSide = R.server(st) === st.near ? "near" : "far";
    if ((e.g[1] < V.NET ? "near" : "far") !== srvSide) return;
    const dx = e.g[0] - V.W_D / 2;
    rl.srv = { half: Math.abs(dx) < 0.4 ? null : dx < 0 ? "L" : "R", who: R.server(st), n: st.n, sn: st.serveN };
    const P = A.pending;
    if (!P || !P.srv || !P.srv.half || !rl.srv.half || P.srv.who !== rl.srv.who || P.srv.n !== st.n || st.serveN !== 1) return;
    if (P.srv.half === rl.srv.half) { P.sameHalf = true; P.pred = AU ? AU.combine(P.base, P.cues, { before: st, hitter: P.hitter, sameHalf: true }) : { w: null, kind: "falta", conf: "media", why: "Vuelve a sacar desde el mismo lado" }; decide(); }
    else if (P.pred.kind && P.pred.kind.startsWith("falta")) { P.pred = { w: null, kind: "punto", conf: "baja", why: "Ha cambiado de lado para sacar: se jugó un punto" }; paintProp(); }
  }
  function resetVision() {
    A.rally = null; A.trail = [];
    if (A.calib) { A.det = A.det || new V.BallDetector({ calib: A.calib, scale: WW / 1024 }); A.tr = new V.Tracker(); A.ev = new V.EventDetector(A.calib); }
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
  const now = () => (A.isFile ? A.video.currentTime * 1000 : performance.now());
  function frame() {
    const i = A.i++, t = now(), img = grab();
    let p = null;
    hear(t);
    if (A.iaOn && A.det) {
      p = A.tr.push(i, A.det.process(img, A.tr.predict(i)));
      const e = A.ev.push(p);
      if (A.ev.isStill) p = null;                          // bola parada en el suelo: no es juego (ni alarga el punto)
      if (p) { if (!A.rally) A.rally = { start: i, last: i, ts: t, tl: t, seen: 0, events: [], bounces: [] }; A.rally.seen++; A.rally.last = i; A.rally.tl = t; }
      if (e && A.rally) { A.rally.events.push(e); if (e.kind === "bote") A.rally.bounces.push([e.x * RP.w / WW, e.y * RP.h / WH, t]); serveSeen(e); }
      // fin del punto: ni bola ni golpes que se oigan (los golpes alargan como mucho hasta 9 s sin ver la bola)
      if (A.rally && t - A.rally.tl > LOST_MS && (t - A.lastHit > 2500 || t - A.rally.tl > 9000)) endRally();
    }
    // jugadores (EXPERIMENTAL): metros, velocidad punta y mapa de calor de cada uno. Con la pista calibrada, un
    // fotograma de cada tres. Se guarda aparte (m.pl), solo lo ve el administrador y NUNCA toca el marcador.
    if (A.calib && window.TLCPlayers && i % 3 === 0 && A.st) {
      A.pt = A.pt || new TLCPlayers.PlayerTracker(A.calib);
      A.ptOut = A.pt.push(img, t, { near: A.st.near, far: R.O(A.st.near) });
      if (!A.plT) A.plT = setInterval(savePlayers, 60000);
    }
    const cv = $(".ail-cv"); if (!cv) return; const o = cv.getContext("2d");
    o.putImageData(img, 0, 0);
    if (A.debug && A.pt) {
      const st = A.pt.stats(), kmh = v => Math.round(v * 3.6);
      for (const [sd, c] of [["near", "#E3FF3B"], ["far", "#4FB3FF"]]) { const q = A.ptOut && A.ptOut[sd]; if (q) { o.strokeStyle = c; o.lineWidth = 1.5; o.strokeRect(q.box[0], q.box[1], q.box[2] - q.box[0], q.box[3] - q.box[1]); } }
      o.fillStyle = "rgba(5,11,31,.75)"; o.fillRect(6, WH - 26, 360, 20); o.fillStyle = "#fff"; o.font = "bold 12px sans-serif";
      o.fillText(`Jugadores (prueba) · cerca ${st.near.dist} m, ${kmh(st.near.vmax)} km/h · lejos ${st.far.dist} m, ${kmh(st.far.vmax)} km/h${st.swaps.length ? " · cambio de lado" : ""}`, 12, WH - 12);
    }
    if (A.debug) {
      drawCourt(o, "rgba(91,255,122,.55)", 1);
      if (p) A.trail.push(p); A.trail = A.trail.filter(q => i - q[0] < 20);
      o.strokeStyle = "#E3FF3B"; o.lineWidth = 2; o.beginPath(); A.trail.forEach(([, x, y], k) => (k ? o.lineTo(x, y) : o.moveTo(x, y))); o.stroke();
      if (p) { o.beginPath(); o.arc(p[1], p[2], 6, 0, 7); o.stroke(); }
      (A.rally ? A.rally.events : []).forEach(e => { o.strokeStyle = e.kind === "bote" ? "#5BFF7A" : "#4FB3FF"; o.beginPath(); o.arc(e.x, e.y, 9, 0, 7); o.stroke(); });
    }
    capture(t, p && A.rally ? [p[1] * RP.w / WW, p[2] * RP.h / WH] : null);
  }
  const rallyInfo = rl => ({ ts: rl.ts, tl: rl.tl, at: Date.now(), bounces: rl.bounces, hits: rl.hits || 0, cov: rl.seen / (rl.last - rl.start + 1) });
  function endRally() {
    const rl = A.rally; resetVision();
    if (!rl || rl.last - rl.start < 15) return;
    A.lastRally = rallyInfo(rl);
    if (A.st.done || A.pending) return;                    // primero hay que resolver lo anterior
    const st = A.st, serverSide = R.server(st) === st.near ? "near" : "far";
    const fps = rl.tl > rl.ts ? Math.min(60, Math.max(5, (rl.last - rl.start) / ((rl.tl - rl.ts) / 1000))) : 30;   // fotogramas procesados por segundo
    const prop = V.judge(rl.events, { serverSide, deuce: (st.game.a + st.game.b) % 2 === 0, coverage: A.lastRally.cov, start: rl.start, fps });
    const toSide = w => (w ? (w === "near" ? st.near : R.O(st.near)) : null);
    const base = { w: toSide(prop.w), kind: prop.kind || "punto", ace: !!prop.ace, why: prop.why, conf: prop.conf };
    const lastHit = rl.events.filter(e => e.kind === "golpe" && !e.void).pop();
    const hitter = lastHit ? toSide(lastHit.g[1] < V.NET ? "near" : "far") : null;
    const cues = (A.cues || []).filter(c => c.t >= rl.ts - 1000);              // lo que se oyó durante el punto («fuera», «falta»…)
    const pred = AU ? AU.combine(base, cues, { before: st, hitter }) : base;
    const meta = { cov: +A.lastRally.cov.toFixed(2), ev: rl.events.slice(0, 30).map(e => [e.i - rl.start, e.kind[0], +e.g[0].toFixed(2), +e.g[1].toFixed(2)]),
      hits: A.hitQ ? rl.hits || 0 : undefined, said: cues.map(c => c.text).join(" · ") || undefined };
    A.pending = { base, cues: cues.slice(), pred, meta, hitter, srv: rl.srv || null };
    decide();
  }

  /* ---------- Decisiones → marcador compartido ---------- */
  /* Todo cambio de este móvil pasa por aquí: se cuenta como «propio» para no confundirlo con uno de otro móvil */
  function send(cmd) {
    A.busy++;
    return SC.commit(A.mid, cmd).then(d => {
      if (!A) return d; A.busy--;
      if (d && d.stale && !(d.ai && d.ai.st)) { A.pending = null; paintProp(); toast(d.done ? "Este partido ya tiene el resultado guardado: el marcador no lo toca" : "Este partido ya se está llevando con «Llevar el marcador»"); return null; }
      if (d && d.stale) { A.rev = d.ai.rev || A.rev; A.st = d.ai.st; A.pending = null; paintProp(); paintScore(true); toast(cmd.k === "undo" ? "Ya lo había deshecho otro móvil" : "Otro móvil se adelantó: queda su marcador"); }
      else if (d && d.ai) { A.rev = Math.max(A.rev, d.ai.rev || 0); A.st = d.ai.st; paintScore(); if (A.st.done && A.step === "live") finish(); }
      else if (cmd.k !== "log" && cmd.k !== "init") { const cur = (Store.matches[A.mid] || {}).ai; if (cur && cur.st) { A.st = cur.st; A.rev = cur.rev || 0; paintScore(); } toast("No se pudo guardar el punto. Revisa la conexión."); }
      return d;
    });
  }
  function apply(dec, how, meta) {
    // dec: {kind:"punto"|"falta"|"falta?"|"let", w:"a"|"b", ace?} · how: auto | confirmado | corregido | manual
    if (A.rally && how !== "auto") { A.lastRally = rallyInfo(A.rally); resetVision(); }   // punto a mano con el peloteo abierto: se cierra sin juzgarlo
    const fault = dec.kind === "falta" || dec.kind === "falta?";
    const cmd = fault ? { k: "fault" } : dec.kind === "let" ? { k: "let" } : { k: "pt", w: dec.w, how: dec.ace ? "ace" : how, ace: !!dec.ace };
    cmd.base = SC.fp(A.st);                                // si otro móvil ya lo apuntó, no se cuenta dos veces
    const pred = A.pending ? A.pending.pred : (how === "auto" ? dec : null);
    cmd.entry = { t: Date.now(), how, pred: pred && { w: pred.w || null, k: pred.kind, why: pred.why || "", c: pred.conf || "" },
      final: { w: dec.w || null, k: fault ? "falta" : dec.kind }, ...(meta || (A.pending && A.pending.meta) || {}) };
    const loc = SC.step({ st: A.st, rev: A.rev, cho: A.seenCho }, cmd);   // al instante aquí; el marcador compartido lo confirma
    if (!loc) return;
    const before = A.st; A.st = loc.st;
    if (cmd.k === "pt") A.lastPt = { before, w: dec.w };
    A.pending = null; paintProp();
    if (A.queue && A.queue.length) setTimeout(nextQueued, 0);
    if (how === "auto") showToast(fault ? "Falta de saque" : dec.ace ? "Ace de " + nmS(dec.w) : "Punto para " + nmS(dec.w), true);
    if (navigator.vibrate) navigator.vibrate(fault ? 8 : 18);
    paintScore(true);
    send(cmd);
    afterPoint(before, loc);
  }
  /* Tras cada cambio: repetición si el punto fue bueno (si REPLAYS); estadísticas en el cambio de lado */
  function afterPoint(before, n) {
    if (n.st.done) return finish();
    const chg = n.cho === n.st.n && n.cho !== A.seenCho;
    if (chg) A.seenCho = n.cho;
    const ended = n.st.n > before.n, clip = ended && REPLAYS ? makeClip(before, n.st) : null;
    if (clip && clip.good) showClip(clip, chg ? showChangeover : null);
    else if (chg) showChangeover();
    else if (ended) hideChangeover();
  }
  function finish() { savePlayers(); if (A.bc) { A.bc.stop(); A.bc = null; } A.step = "end"; drawStep(); }
  /* Cambios hechos desde otro móvil (el del rival o quien apunte) */
  function pullRemote() {
    if (!A || A.step !== "live" || A.busy) return;
    const ai = (Store.matches[A.mid] || {}).ai;
    if (!ai || !ai.st || (ai.rev || 0) <= A.rev) return;
    const before = A.st, changed = JSON.stringify(ai.st) !== JSON.stringify(before);
    A.rev = ai.rev; A.st = ai.st;
    if (!changed) return;                                  // solo cambió el registro, no el marcador
    const P = A.pending;
    if (P && P.pred && ai.st.n > before.n) send({ k: "log", entry: { t: Date.now(), how: "otro móvil", pred: { w: P.pred.w || null, k: P.pred.kind, why: P.pred.why || "", c: P.pred.conf || "" }, final: { w: (ai.st.last && ai.st.last.w) || null, k: "punto" }, ...(P.meta || {}) } });
    if (A.rally) { A.lastRally = rallyInfo(A.rally); resetVision(); }   // ese peloteo ya lo apuntó otro: no se juzga otra vez
    A.cues = []; A.pending = null; paintProp(); paintScore(true);
    showToast("Marcador actualizado desde otro móvil");
    afterPoint(before, ai);
  }
  async function undo() {
    if (A.rp) A.rp.close(true);
    const d = await send({ k: "undo", base: SC.fp(A.st) });
    if (!A) return;
    if (!d) { toast("No hay nada que deshacer"); return; }
    if (d.stale) return;
    A.pending = null; A.seenCho = d.ai.cho; paintProp(); hideChangeover(); toast("Último punto deshecho");
  }

  /* ---------- Repeticiones ---------- */
  function capture(t, p) {
    if (A.encBusy || !A.rc || (A.lastCap != null && t >= A.lastCap && t - A.lastCap < RP.every)) return;   // ~12 imágenes/s, JPEG pequeño
    A.lastCap = t; A.encBusy = true; A.rcx.drawImage(A.work, 0, 0, RP.w, RP.h);
    A.rc.toBlob(b => {
      if (!A) return; A.encBusy = false; if (!b) return;
      A.buf.push({ t, b, p }); while (A.buf.length && A.buf[0].t < t - RP.keep) A.buf.shift();
    }, "image/jpeg", 0.66);
  }
  const lastT = () => (A.buf.length ? A.buf[A.buf.length - 1].t : now());
  /* Un clip por punto: el peloteo que vio la IA o, si no, desde el punto anterior (máx. 12 s) */
  function makeClip(before, st) {
    const end = lastT(), rl = A.lastRally && Date.now() - A.lastRally.at < 20000 ? A.lastRally : null;
    let from = rl ? rl.ts - 1500 : Math.max(A.lastPointT != null ? A.lastPointT : -Infinity, end - RP.clipMax);
    const to = rl ? Math.min(end, rl.tl + 1200) : end;
    if (to - from > RP.clipMax) from = to - RP.clipMax;
    A.lastPointT = end; A.lastRally = null;
    const frames = A.buf.filter(f => f.t >= from && f.t <= to);
    if (frames.length < 6) return null;
    const w = st.last && st.last.w, L = R.label(st), sets = R.toSets(st), setWon = st.sets.length !== before.sets.length;
    const gameWon = setWon || st.cur.a + st.cur.b !== before.cur.a + before.cur.b;
    const track = !!(rl && rl.cov >= 0.5 && frames.filter(f => f.p).length >= 6);       // trayectoria solo si la IA vio de verdad la bola
    const bounces = track ? rl.bounces.map(([x, y, bt]) => [x, y, frames.findIndex(f => f.t >= bt)]).filter(b => b[2] >= 0) : [];
    const head = gameWon && w ? `${setWon ? "Set" : "Juego"} para ${nm(A.m[w])}` : st.mode === "game" ? `${L.a}-${L.b}` : `TB ${L.a}-${L.b}`;
    const dur = Math.round(frames[frames.length - 1].t - frames[0].t), why = good(before, st, dur, rl);
    const clip = { id: Math.random().toString(36).slice(2, 10), n: st.n, w, a: A.m.a, b: A.m.b, at: Date.now(), dur, good: !!why, tag: why || "",
      score: `${head} · ${sets.map(x => `${x.a}-${x.b}`).join(" ")}`, frames, track, bounces, w0: RP.w, h0: RP.h, thumb: "" };
    thumbOf(frames[Math.floor(frames.length * 0.4)].b).then(u => { clip.thumb = u; if (A && A.bc) A.bc.addClip(clip); });
    A.clips.push(clip); while (A.clips.length > 40) A.clips.shift();
    return clip;
  }
  /* ¿Buen punto? (merece repetición sola, aquí y en los móviles que miran) → el rótulo de la repetición, o "" */
  function good(before, st, dur, rl) {
    if (!st.last || !st.last.w || st.last.df) return "";                       // dobles faltas: no
    const pr = R.pressure(before), who = nm(A.m[st.last.w]);
    if (pr && st.last.w === pr.w) return pr.kind === "partido" ? "Punto de partido" : pr.kind === "set" ? `Set para ${who}` : pr.kind === "break" ? `Break de ${who}` : "";
    if (pr && pr.kind !== "juego") return `Bola de ${pr.kind} salvada`;
    if (dur >= LONG_MS) return "Gran punto";
    if (rl && rl.hits >= 8) return "Peloteo largo";
    return "";
  }
  function thumbOf(blob) {
    return createImageBitmap(blob).then(bm => { const c = document.createElement("canvas"); c.width = 192; c.height = 108; c.getContext("2d").drawImage(bm, 0, 0, 192, 108); return c.toDataURL("image/jpeg", 0.6); }).catch(() => "");
  }
  function showClip(clip, then) {
    const el = $(".ail-rp"); if (!el || !window.TLCLive) { if (then) then(); return; }
    const best = A.clips.reduce((x, y) => (y.dur > x.dur ? y : x), clip);
    A.rp = TLCLive.playClip(el, { ...clip, best: best === clip && clip.dur >= 6000 }, { track: clip.track, onEnd: () => { if (A) A.rp = null; if (then) then(); } });
  }
  function replay() {
    const c = A.clips[A.clips.length - 1];
    if (c) return showClip(c);
    const t = lastT(), frames = A.buf.filter(f => f.t >= t - 8000);
    if (frames.length >= 6) showClip({ id: "x", n: A.st.n + 1, w: null, a: A.m.a, b: A.m.b, dur: frames[frames.length - 1].t - frames[0].t, score: "", frames, w0: RP.w, h0: RP.h });
    else toast("Aún no hay imágenes para repetir");
  }

  /* ---------- Retransmisión (TLC LIVE) ---------- */
  /* Lo único que hace falta ver durante el partido: en directo, tiempo, espectadores, conexión, IA y pantalla */
  function paintHud() {
    const el = $(".tc-hud"); if (!el || !A) return;
    const s = Math.floor((Date.now() - A.liveT0) / 1000), hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = s % 60;
    const t = (hh ? hh + ":" + String(mm).padStart(2, "0") : mm) + ":" + String(ss).padStart(2, "0");
    const bc = A.bc, n = bc ? bc.count() : 0, w = bc && bc.connecting ? bc.connecting() : 0, on = !!bc && !A.lostCam;
    const net = !navigator.onLine ? `<i class="bad">Sin internet</i>` : w ? `<i class="mid">Conectando a ${w}</i>` : A.relay === false ? `<i class="mid">Red: mejor wifi</i>` : `<i class="ok">Red OK</i>`;
    const awake = A.lock && !A.lock.released ? "" : `<i class="mid">Pantalla: puede apagarse</i>`;
    el.innerHTML = `<b class="${on ? "on" : ""}">${on ? `<span class="livedot"></span>LIVE` : "PAUSA"}</b><span>${t}</span><span>👁 ${n}</span>${net}<span>${A.ai ? (A.iaOn ? "IA activa" : "IA en pausa") : "Marcador manual"}</span>${awake}`;
  }
  function startBroadcast() {
    if (A.relay === undefined && window.TLCLive && TLCLive.relay) TLCLive.relay().then(t => { if (A) A.relay = t; });
    if (!window.TLCLive || !window.RTCPeerConnection || A.bc) return;
    let stream = null, scale = 1;
    if (A.stream) { stream = A.stream; const s = A.stream.getVideoTracks()[0].getSettings(); scale = s.height > 400 ? s.height / 360 : 1; }
    else if (A.work.captureStream) stream = A.work.captureStream(25);           // vídeo de prueba: se emite lo que se analiza
    if (!stream) return;
    const onair = n => { const el = $(".ail-onair"); if (el) { el.hidden = false; el.innerHTML = `<span class="livedot"></span>EN DIRECTO · 👁 ${n}`; } };
    A.bc = TLCLive.host(A.mid, stream, { scale, onViewers: onair, thumb: () => { try { const c = document.createElement("canvas"); c.width = 192; c.height = 108; c.getContext("2d").drawImage(A.work, 0, 0, 192, 108); return c.toDataURL("image/jpeg", 0.55); } catch (_) { return ""; } } });
    onair(0);
  }

  /* ---------- Cambio de lado: cómo va el partido ---------- */
  function showChangeover() {
    const el = $(".ail-cho"); if (!el) return;
    el.hidden = false;
    el.innerHTML = `<small class="ail-k">🔄 Cambio de lado</small><b>${esc(scoreText({ sets: R.toSets(A.st) }))}</b>${statsHTML()}<button class="btn ball" data-ail="cho-x">Seguir</button>`;
    clearTimeout(A.choT); A.choT = setTimeout(hideChangeover, 90000);
  }
  function hideChangeover() { const el = A && $(".ail-cho"); if (el) { el.hidden = true; el.innerHTML = ""; } }

  /* ---------- Marcador y avisos ---------- */
  function paintScore(anim) {
    const el = $(".ail-sb"); if (!el) return; const st = A.st, L = R.label(st), sets = R.toSets(st), srv = R.server(st), pr = R.pressure(st);
    el.innerHTML = ["a", "b"].map(sd => `<div class="ail-sbr" style="--c:${col(A.m[sd])}">
      <img src="${IMG(A.m[sd])}" alt=""><b>${esc(nm(A.m[sd]))}</b><i class="ail-srv ${srv === sd ? "on" : ""}" title="Saca"></i>
      ${sets.map(s => `<span class="ail-set">${s[sd]}${s.tb ? `<sup>${s.tb[sd]}</sup>` : ""}</span>`).join("")}<span class="ail-gp ${anim ? "pop" : ""}">${L[sd]}</span></div>`).join("")
      + `<div class="ail-sbx">${st.serveN === 2 ? "<em>2.º saque</em>" : ""}${pr ? `<em class="hot">Bola de ${pr.kind} · ${esc(nmS(pr.w))}</em>` : L.txt ? `<em>${L.txt}</em>` : ""}</div>`;
  }
  function paintStatus() {
    const el = $(".ail-status"); if (!el) return;
    const mic = A.iaOn && A.voice ? `<span class="mic">🎙 ${esc(A.voice)}${A.heard && now() - A.heardT < 8000 ? ` · «${esc(A.heard)}»` : ""}</span>` : "";
    el.innerHTML = !A.ai ? "" : !A.iaOn ? `<span class="off">Marcador manual</span>` : (A.pending ? `<span class="wait">Confirma el punto</span>` : "") + mic;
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
      el.innerHTML = `<b>¿${p.ace ? "Ace de" : "Punto para"} ${esc(nmS(p.w))}?</b>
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
    A.toastT = setTimeout(() => el.classList.remove("on"), 5000);
  }

  /* ---------- Resultado del servicio de visión (events.jsonl o JSON del servicio) ----------
     Solo usa las decisiones de punto: faltas de saque y ganadores. Lo dudoso (UNKNOWN o confianza baja)
     se pregunta; lo de confianza media se confirma; solo lo de confianza alta se apunta solo. */
  async function importEvents(file) {
    let evs = [];
    try {
      const t = (await file.text()).trim();
      evs = t.startsWith("{") && !t.includes("\n{") ? (JSON.parse(t).events || []) : t.split("\n").filter(Boolean).map(l => JSON.parse(l));
    } catch (_) { toast("No es un fichero de análisis válido"); return; }
    const keep = evs.filter(e => ["FIRST_SERVE_FAULT", "SECOND_SERVE_FAULT", "POINT_WINNER", "UNKNOWN"].includes(e.type)).sort((a, b) => a.frame - b.frame);
    A.queue = keep.map(e => ({ src: e, kind: e.type.includes("FAULT") ? "falta" : e.type === "POINT_WINNER" ? "punto" : "?", side: e.side || null,
      conf: e.type === "UNKNOWN" ? "baja" : e.level, why: `${e.reason} · ${Math.floor(e.t / 60)}:${String(Math.round(e.t % 60)).padStart(2, "0")}` }));
    toast(A.queue.length ? "Vídeo cargado: te pregunto solo los puntos dudosos" : "El análisis no trae puntos");
    nextQueued();
  }
  function nextQueued() {
    while (A && A.queue && A.queue.length && !A.pending && !A.st.done) {
      const q = A.queue.shift(), st = A.st, w = q.side ? (q.side === "near" ? st.near : R.O(st.near)) : null;
      const meta = { from: "video", frame: q.src.frame, ev: [], cov: (q.src.evidence && q.src.evidence.coverage) || null };
      if (q.conf === AUTO_CONF && (q.kind === "falta" || w)) { apply({ kind: q.kind, w, why: q.why }, "auto", meta); continue; }
      A.pending = { pred: { w, kind: q.kind === "?" ? "punto" : q.kind, why: q.why, conf: q.conf }, meta }; paintProp();
    }
  }

  /* ---------- Eventos ---------- */
  document.addEventListener("change", e => {
    if (!A || !e.target.closest) return;
    const f = e.target.closest('[data-ail="file"]'); if (f && f.files && f.files[0]) startFile(f.files[0]);
    const im = e.target.closest('[data-ail="import"]'); if (im && im.files && im.files[0]) importEvents(im.files[0]);
  });
  document.addEventListener("click", e => {
    if (!e.target.closest) return;
    const o = e.target.closest("[data-ai-open]"); if (o) { if (typeof closeModal === "function") closeModal(); return open(o.dataset.aiOpen); }
    const b = e.target.closest("[data-ail]"); if (!b || !A) return;
    const k = b.dataset.ail, sd = b.dataset.side, P = A.pending;
    const act = {
      close: () => close(), cam: () => startCam(), recam: () => reCam(),
      golive: () => { cancelAnimationFrame(A.raf); clearInterval(A.chkT); toSetup(); },
      redo: () => { A.taps = []; A.calib = null; A.auto = "manual"; drawStep(); },
      manual: () => { A.auto = "manual"; A.taps = []; A.calib = null; drawStep(); },
      skip: () => { A.taps.push(null); afterTap(); },
      "calib-ok": () => { cancelAnimationFrame(A.raf); toSetup(); },
      near: () => { A.near = sd; drawStep(); }, first: () => { A.first = sd; drawStep(); }, start: () => startMatch(),
      "sc-ns": () => { A.sc.ns = +b.dataset.v; drawStep(); },
      "sc-up": () => { scStep(b.dataset.f, sd, +1); drawStep(); }, "sc-dn": () => { scStep(b.dataset.f, sd, -1); drawStep(); },
      pt: () => apply({ kind: "punto", w: sd }, P ? "corregido" : "manual"),
      fault: () => apply({ kind: "falta" }, "manual"), let: () => apply({ kind: "let" }, "manual"),
      undo: () => undo(), replay: () => replay(), "cho-x": () => hideChangeover(),
      ia: () => { A.iaOn = !A.iaOn; resetVision(); if (A.iaOn) startAudio(); b.textContent = A.iaOn ? "⏸ Pausar IA" : "▶ Activar IA"; paintStatus(); },
      debug: () => { A.debug = !A.debug; b.textContent = A.debug ? "🙈 Ocultar trazos" : "👁 Trazos"; },
      "ok-pt": () => P && apply({ kind: "punto", w: P.pred.w, ace: P.pred.ace, why: P.pred.why }, "confirmado"),
      "ok-fault": () => apply({ kind: "falta" }, P && P.pred.kind.startsWith("falta") ? "confirmado" : "corregido"),
      "pt-fix": () => apply({ kind: "punto", w: sd }, "corregido"),
      dismiss: () => { if (P) send({ k: "log", entry: { t: Date.now(), how: "ignorado", pred: { w: P.pred.w, k: P.pred.kind, why: P.pred.why, c: P.pred.conf }, final: null, ...P.meta } }); A.pending = null; paintProp(); nextQueued(); },
      end: () => { if (confirm("¿Salir? El marcador queda guardado y puedes seguir luego.")) close(); },
    }[k];
    if (act) act();
  });

  /* ---------- En la ficha del partido: el Marcador IA, solo para LIVE_TEAM; el mapa de calor, para todos ---------- */
  SC.sheet((m, id) => (!result(m) && team() && navigator.mediaDevices && navigator.mediaDevices.getUserMedia
    ? `<div class="ail-entry"><button class="btn ball" data-ai-open="${id}">🤖 Marcador IA <small>beta</small></button><span>La IA sigue la bola con la cámara y lleva el marcador. Tú confirmas cuando duda.</span></div>` : ""));

  /* ---------- En la ficha: jugadores (EXPERIMENTAL, solo el administrador hasta validarlo) ----------
     Metros, velocidad punta y mapa de calor de cada uno, visto desde su propio fondo. */
  function plRead(p) {                                         // dónde juega: fondo / red, su izquierda / derecha
    const h = p.heat || [], tot = h.reduce((x, y) => x + y, 0) || 1; let back = 0, net = 0, left = 0;
    for (let r = 0; r < 16; r++) for (let c = 0; c < 16; c++) { const v = h[r * 16 + c] || 0, Y = r - 4 + 0.5, X = c - 2.5 + 0.5;
      if (Y < 0.5) back += v; if (Y > V.SB + 1) net += v; if (X < V.W_D / 2) left += v; }
    return { back: Math.round(back / tot * 100), net: Math.round(net / tot * 100), left: Math.round(left / tot * 100) };
  }
  const heatMemo = {};
  SC.sheet((m, id) => {
    if (!m.pl || !m.pl.p) return "";                     // si se retransmitió con seguimiento, lo ve todo el mundo
    const pa = m.pl.p.a, pb = m.pl.p.b; if (!pa && !pb) return "";
    let img = "";
    if (window.TLCCourtHeat) { const k = id + ":" + m.pl.at; img = heatMemo[k] || (heatMemo[k] = TLCCourtHeat.render({ left: pa && pa.heat, right: pb && pb.heat })); }
    const col1 = k => { const p = m.pl.p[k]; if (!p) return `<div class="pl-col"></div>`; const q = plRead(p);
      return `<div class="pl-col"><b style="--c:${col(m[k])}">${esc(nm(m[k]))}</b>
        <div class="pl-big">${p.dist >= 1000 ? (p.dist / 1000).toFixed(2) + "<small> km</small>" : Math.round(p.dist) + "<small> m</small>"}</div>
        <div class="pl-sub">punta <b>${Math.round(p.vmax * 3.6)} km/h</b></div>
        <div class="pl-bars">${[["Detrás del fondo", q.back], ["Cerca de la red", q.net], ["Su lado izquierdo", q.left]].map(([t, v]) =>
          `<div class="pl-bar"><span>${t}</span><em>${v} %</em><i style="--v:${v}%"></i></div>`).join("")}</div></div>`; };
    return `<div class="pl-card"><div class="pl-h"><b>Mapa de calor</b><small>Datos de la cámara · prueba</small></div>
      ${img ? `<div class="pl-court"><img src="${img}" alt="Mapa de calor de la pista"><span class="pl-n l">${esc(nm(m.a))}</span><span class="pl-n r">${esc(nm(m.b))}</span></div>
      <div class="pl-legend"><span>menos tiempo</span><i></i><span>más tiempo</span></div>` : ""}
      <div class="pl-cols">${col1("a")}${col1("b")}</div></div>`;
  });

  window.TLCAiLive = { open, close };
})();
