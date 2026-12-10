/* =====================================================================
   TLC · Marcador compartido del partido (estado + persistencia + panel)
   ---------------------------------------------------------------------
   Un único marcador para todos los móviles: el que graba (con o sin IA),
   el del rival, y quien mire. Vive en el propio partido de Firestore:
     m.ai = { st, rev, prev[], pts[], log[], cho, at, v }
       st    estado del motor de reglas (ai-rules.js)
       rev   sube con cada cambio (así cada móvil sabe si va atrasado)
       prev  últimos estados, para deshacer
       pts   historial punto a punto: "a0b" = gana a, set 0, sacaba b
       log   cada decisión (propuesta de la IA, confirmación, corrección…)
       cho   número de punto en el que tocó cambio de lado
   Cada cambio es una transacción sobre el último estado guardado: dos
   móviles a la vez no se pisan.
   La parte pura (step) también funciona en Node para las pruebas.
   ===================================================================== */
(function (root) {
  "use strict";
  const R = root.TLCRules || (typeof require === "function" ? require("./ai-rules.js") : null);
  const MAX_PREV = 15, MAX_LOG = 300;

  /* cmd: {k:"init", st} | {k:"pt", w, how, ace} | {k:"fault"} | {k:"let"} | {k:"edit", to} | {k:"undo"} | {k:"log"}; cmd.entry = registro opcional.
     cmd.base = huella del marcador que veía quien lo apunta (fp). Si al guardar el marcador ya es otro, alguien se adelantó
     (los dos jugadores apuntando el mismo punto, o dos «Deshacer»): no se aplica dos veces → { stale: true, ai }.
     Devuelve el nuevo m.ai, o null si no hay nada que hacer (deshacer sin historial, partido acabado). */
  const fp = st => (st ? `${st.n}.${st.serveN}.${(st.sets || []).length}.${st.e || 0}` : "");
  function step(ai, cmd, by) {
    if (cmd.base != null && cmd.k !== "log" && cmd.k !== "init" && fp(ai.st) !== cmd.base) return { stale: true, ai };
    const n = { ...ai, prev: [...(ai.prev || [])], log: [...(ai.log || [])], pts: [...(ai.pts || [])] }, before = ai.st;
    if (cmd.k === "init") { n.st = cmd.st; n.prev = []; n.cho = null; n.pts = []; }
    else if (cmd.k === "undo") {
      if (!n.prev.length) return null;
      n.st = JSON.parse(n.prev.pop());
      for (let j = n.log.length - 1; j >= 0; j--) if (n.log[j].final && !n.log[j].undone) { n.log[j] = { ...n.log[j], undone: true }; break; }
      if (n.cho > n.st.n) n.cho = null;
      n.pts = n.pts.slice(0, n.st.n);
    } else if (cmd.k !== "log") {
      if (!before || before.done) return null;
      n.prev.push(JSON.stringify(before)); if (n.prev.length > MAX_PREV) n.prev.shift();
      if (cmd.k === "edit") { try { n.st = R.edit(before, cmd.to); } catch (_) { return null; } n.cho = null; }
      else n.st = cmd.k === "fault" ? R.fault(before) : cmd.k === "let" ? R.letServe(before) : R.point(before, cmd.w, { how: cmd.how || "", ace: !!cmd.ace });
      if (cmd.k !== "edit" && n.st.near !== before.near && !n.st.done) n.cho = n.st.n;   // cambio de lado
      if (n.st.n > before.n) n.pts.push(n.st.last.w + before.sets.length + R.server(before));
    }
    if (cmd.entry) { n.log.push({ ...cmd.entry, n: n.st.n, by: by || "" }); if (n.log.length > MAX_LOG) n.log = n.log.slice(-MAX_LOG); }
    n.v = 1; n.rev = (ai.rev || 0) + 1; n.at = Date.now();
    return n;
  }
  const isLive = m => !!(m && m.ai && m.ai.st && !m.ai.st.done && m.status === "live");
  /* Regla de oro: lo que escribe el marcador / la IA / el directo NUNCA cambia el resultado de un partido terminado
     (estado y sets de un partido «done» o «wo»). Solo el formulario «Meter / Corregir resultado» puede. */
  const keepsResult = (cur, d) => !cur || (cur.status !== "done" && cur.status !== "wo") || (!!d && d.status === cur.status && JSON.stringify(d.sets || []) === JSON.stringify(cur.sets || []));
  const core = { step, isLive, fp, keepsResult };
  if (typeof module === "object" && module.exports) { module.exports = core; return; }
  if (!R) return;

  /* ---------------- Persistencia (navegador) ---------------- */
  function docOf(cur, n, mid) {
    const m0 = getMatch(mid) || {};
    const d = { ...cur, ai: n, status: n.st.done ? "done" : "live", sets: R.toSets(n.st) };
    if (m0.playoff) { d.a = m0.a; d.b = m0.b; }
    return d;
  }
  /* Cambio atómico de un partido: fn(doc actual) → doc nuevo, o null para no escribir. Devuelve el doc guardado o null. */
  async function patch(mid, fn) {
    if (Store.db && Store.db.runTransaction) {
      try {
        const ref = Store.db.collection("matches").doc(mid);
        const d = await Store.db.runTransaction(async t => {
          const snap = await t.get(ref), cur = snap.exists ? snap.data() : {}, d0 = fn(cur);
          const d = d0 && !keepsResult(cur, d0) ? null : d0;              // segunda red: nunca se pisa un resultado
          if (d && d !== cur) { d.updated = Date.now(); t.set(ref, d); }
          return d;
        });
        if (d) { Store.matches[mid] = d; Store.bump(); }
        return d || null;
      } catch (e) { console.warn("Partido: sin transacción, se guarda directo", e); }
    }
    const cur = JSON.parse(JSON.stringify(Store.matches[mid] || {})), d = fn(cur);
    if (!d || !keepsResult(cur, d)) return null;
    if (d === cur) return d;
    return (await Store.setMatch(mid, d)) ? d : null;
  }
  /* Devuelve el doc guardado · null si falló · { stale: true, ai } si otro móvil ya lo había cambiado (no se aplica) */
  async function commit(mid, cmd) {
    const by = (typeof S !== "undefined" && S.me) || "";
    let stale = null;
    const d = await patch(mid, cur => {
      stale = null;                                        // la transacción puede repetirse: se decide con el último doc leído
      // NUNCA se escribe encima de un partido con resultado guardado (formulario «Meter resultado final» o WO)
      if (cur.status === "done" || cur.status === "wo") { stale = { stale: true, done: true, ai: null }; return null; }
      if (cmd.k === "init") {
        if (isLive(cur)) return cur;
        // ni encima de un partido que se está llevando con el marcador clásico (ya tiene juegos apuntados)
        if (cur.sets && cur.sets.length) { stale = { stale: true, classic: true, ai: null }; return null; }
        return docOf(cur, step({ rev: (cur.ai && cur.ai.rev) || 0 }, cmd, by), mid);
      }
      if (!cur.ai || !cur.ai.st) return null;
      const n = step(cur.ai, cmd, by);
      if (n && n.stale) { stale = n; return null; }
      return n ? docOf(cur, n, mid) : null;
    });
    return stale || d;
  }

  /* ---------------- Quién puede qué ---------------- */
  const isAdmin = () => { try { return !!(typeof Store !== "undefined" && Store.isAdmin); } catch (_) { return false; } };
  const plays = m => !!(typeof S !== "undefined" && S.me && m && (S.me === m.a || S.me === m.b));
  /* Árbitro: cualquiera de la liga que esté mirando puede llevar el marcador (m.ref = {id, at}). Uno a la vez; se puede relevar. */
  const me = () => (typeof S !== "undefined" && S.me) || "";
  const isRef = m => !!(m && m.ref && m.ref.id && m.ref.id === me());
  const refName = m => (m && m.ref && m.ref.id ? nm(m.ref.id) : "");
  // equipo del directo (LIGA_CONFIG.LIVE_TEAM): como el organizador para llevar el marcador de cualquier partido
  const inTeam = () => typeof S !== "undefined" && !!S.me && ((window.LIGA_CONFIG || {}).LIVE_TEAM || []).includes(S.me);
  const canScore = m => isAdmin() || inTeam() || plays(m) || isRef(m);
  async function claimRef(mid) { const id = me(); if (!id) return null; return patch(mid, cur => ({ ...cur, ref: { id, at: Date.now() } })); }
  async function dropRef(mid) { const id = me(); return patch(mid, cur => (cur.ref && cur.ref.id === id ? { ...cur, ref: null } : null)); }
  /* Empezar a llevar un partido que nadie ha empezado (sin cámara): marcador a 0-0 y tú de árbitro */
  async function startAsRef(mid, first) {
    const d = await commit(mid, { k: "init", st: R.create({ first, near: first }) });
    if (!d || d.stale) return d;
    return claimRef(mid);
  }

  /* ---------------- Marcador grande (ficha del partido, Match Center) ---------------- */
  function scoreRows(m, cls = "lv") {
    const st = m.ai.st, L = R.label(st), sets = R.toSets(st), srv = R.server(st);
    return ["a", "b"].map(sd => `<div class="${cls}-r" style="--c:${col(m[sd])}"><img src="${IMG(m[sd])}" alt=""><b>${esc(nm(m[sd]))}</b><i class="${cls}-srv ${srv === sd && !st.done ? "on" : ""}" title="Saca"></i>`
      + sets.map((x, i) => `<span class="${cls}-set ${i === sets.length - 1 && !st.done ? "cur" : ""}">${x[sd]}${x.tb ? `<sup>${x.tb[sd]}</sup>` : ""}</span>`).join("")
      + (st.done ? "" : `<span class="${cls}-gp">${L[sd]}</span>`) + `</div>`).join("");
  }
  function chips(m) {
    const st = m.ai.st, L = R.label(st), pr = R.pressure(st);
    return [st.serveN === 2 ? "2.º saque" : "", pr ? `Bola de ${pr.kind} · ${nm(m[pr.w])}` : L.txt].filter(Boolean);
  }
  function lastText(m) {
    const st = m.ai.st;
    if (st.last && st.last.w) return `Último punto: <b>${esc(nm(m[st.last.w]))}</b>${st.last.df ? " · doble falta" : st.last.how === "ace" ? " · ace" : ""}`;
    if (st.last && st.last.fault) return "Falta de primer saque";
    return "";
  }

  /* ---------------- Lo que diría un juez de silla ----------------
     Arriba del todo: el marcador cantado («40-15», «Iguales», «Ventaja Pepe», «Tie-break · 3-2 Pepe»),
     quién saca, con qué saque y desde qué lado, y lo que acaba de pasar (juego, rotura, cambio de lado,
     set, empieza el tie-break…). Todo sale del motor de reglas: no hay nada que interpretar. */
  const NMf = m => sd => String(nm(m[sd])).split(" ")[0];
  function prevSt(m) { const p = m.ai.prev || []; try { return p.length ? JSON.parse(p[p.length - 1]) : null; } catch (_) { return null; } }
  function callHTML(m) {
    const st = m.ai.st, N = NMf(m), c = R.call(st, N), si = R.serveInfo(st), pr = R.pressure(st);
    const ev = R.events(prevSt(m), st, N).filter(e => e.k !== "ace" && e.k !== "df" || true);
    const big = ev.find(e => ["match", "set", "stb", "tb", "game"].includes(e.k)), cho = ev.find(e => e.k === "cho"), small = ev.filter(e => ["fault", "let", "df", "ace"].includes(e.k));
    const srvTxt = si ? `🎾 Saca <b>${esc(N(si.srv))}</b> · desde la ${si.side}${si.left ? ` · ${si.left === 1 ? "le queda 1 punto" : "le quedan 2 puntos"} sacando` : ""}` : "";
    return `<div class="lv-call">
      ${big ? `<div class="lv-ev ${big.k}">${esc(big.txt)}</div>` : ""}${cho ? `<div class="lv-ev cho">🔄 Cambio de lado</div>` : ""}
      ${small.length && !big ? `<div class="lv-ev s">${small.map(e => esc(e.txt)).join(" · ")}</div>` : ""}
      ${st.done ? "" : `<div class="lv-call-s"><b>${esc(c.score)}</b>${c.txt ? `<span>${esc(c.txt)}</span>` : ""}${pr ? `<i>Bola de ${pr.kind} · ${esc(N(pr.w))}</i>` : ""}</div>
      <div class="lv-call-srv">${srvTxt}</div>`}</div>`;
  }
  function undoText(m) {
    const st = m.ai.st, l = st.last || {}, N = NMf(m);
    if (l.df) return `doble falta (${esc(N(l.srv))})`;
    if (l.w) return `punto ${esc(N(l.w))}${l.how === "ace" ? " (ace)" : ""}`;
    if (l.fault) return "falta";
    if (l.let) return "let";
    return "último cambio";
  }
  /* Cantar el marcador en voz alta (opcional, en el móvil del árbitro): voz del propio móvil, sin coste */
  const VOICE_K = "tlc_voice";
  const voiceOn = () => { try { return localStorage.getItem(VOICE_K) === "1"; } catch (_) { return false; } };
  function speak(m) {
    if (!voiceOn() || !window.speechSynthesis || !m || !m.ai) return;
    const st = m.ai.st, N = NMf(m), ev = R.events(prevSt(m), st, N), c = R.call(st, N);
    const say = ev.filter(e => e.k !== "fault" || true).map(e => e.k === "tb" ? "Tie-break" : e.k === "stb" ? "Super tie-break" : e.txt.replace(/·/g, ",")).join(". ");
    const sc = st.done || ev.some(e => ["game", "set", "match"].includes(e.k)) ? "" : (c.txt && !/^(Quince|Treinta) iguales$/.test(c.txt) && !/^Tie/.test(c.txt) && !/^Super/.test(c.txt) ? c.txt : spell(c.score));
    const u = new SpeechSynthesisUtterance([say, sc].filter(Boolean).join(". ")); u.lang = "es-ES"; u.rate = 1.05;
    try { speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (_) {}
  }
  const SPELL = { "0": "nada", "15": "quince", "30": "treinta", "40": "cuarenta" };
  function spell(sc) { const [x, y] = sc.split("-"); if (!SPELL[x] || !SPELL[y]) return sc.replace("-", " a "); return x === y ? `${SPELL[x]} iguales` : `${SPELL[x]}, ${SPELL[y]}`; }

  /* ---------------- Panel en la ficha del partido ----------------
     Todos ven el marcador en directo. Los dos jugadores, y el organizador, pueden apuntar o corregir. */
  /* Apuntar: punto, falta, doble falta, ace, let y deshacer. Tras un punto apuntado aquí, «¿cómo acabó?»
     (winner, error forzado, error no forzado): no cambia el marcador, pero queda en el registro y en las estadísticas.
     El saque se apunta solo con dos botones: ace (punto del que saca) y doble falta (punto del que resta). */
  const HOW = [["winner", "Winner"], ["ef", "Error forzado"], ["enf", "Error no forzado"]];
  let mine = null;                                         // último punto apuntado desde este móvil: {mid, n, at}
  function panelHTML(m, opt = {}) {
    const cho = m.ai.cho === m.ai.st.n, c = chips(m), last = lastText(m), st = m.ai.st;
    const ask = mine && mine.mid === m.id && mine.n === st.n && Date.now() - mine.at < 20000 && st.last && st.last.w && !st.last.df && st.last.how !== "ace";
    const si = R.serveInfo(st), sname = si && esc(nm(m[si.srv]));
    // en el orden en que pasa el punto: primero el saque (falta, ace, let), luego quién gana el punto
    const ed = canScore(m) && si ? `<div class="lv-serve"><span class="lv-serve-t">Saque de ${sname}</span>
        <div class="lv-row"><button data-lv="ace">Ace</button><button data-lv="double" class="warn">Doble falta</button></div></div>
      <div class="lv-pts">${["a", "b"].map(sd => `<button class="lv-pt" data-lv="pt" data-side="${sd}" style="--c:${col(m[sd])}">Punto <b>${esc(nm(m[sd]))}</b></button>`).join("")}</div>
      ${ask ? `<div class="lv-how"><span>¿Cómo ganó ${esc(String(nm(m[st.last.w])).split(" ")[0])} el punto? <small>(opcional)</small></span>${HOW.map(([k, l]) => `<button data-lv="how" data-how="${k}">${l}</button>`).join("")}</div>` : ""}
      ${(m.ai.prev || []).length ? `<button class="lv-undo" data-lv="undo">↩ Deshacer: ${undoText(m)}</button>` : ""}` : "";
    if (opt.lean) return `${callHTML(m)}${scoreRows(m)}${ed}`;
    return `<div class="lv-head"><span class="livedot"></span> Marcador en directo</div>${callHTML(m)}${scoreRows(m)}${ed}
      <details class="lv-stats"${cho ? " open" : ""}><summary>Estadísticas del partido</summary>${window.TLCStats ? TLCStats.html(m, m.ai) : ""}</details>`;
  }
  function mountPanel(id) {
    const body = document.querySelector("#modal .sheet-body"); if (!body) return;
    const m = shown(getMatch(id)); let box = body.querySelector(".lv");
    if (!isLive(m)) { if (box) box.remove(); return; }
    body.querySelectorAll('[data-act="live"]').forEach(x => x.remove());     // el marcador manual por juegos: este lo sustituye
    if (!box) { box = document.createElement("div"); box.className = "lv"; box.dataset.mid = id; const top = body.querySelector(".sheet-live"); top ? top.after(box) : body.prepend(box); }
    const key = `${m.ai.rev}|${canScore(m)}|${Q && Q.mid === id ? Q.items.length : 0}`;
    if (box.dataset.key === key) return;
    const wasOpen = !!box.querySelector("details[open]"), cho = m.ai.cho === m.ai.st.n;
    box.innerHTML = panelHTML(m); box.dataset.key = key; box.classList.toggle("pending", !!(Q && Q.mid === id && Q.items.length));
    if (wasOpen && !cho) { const d = box.querySelector("details"); if (d) d.open = true; }
  }
  /* Cola de toques: cada toque se ve AL MOMENTO y se guarda en la nube en orden. Tocar rápido o con poca
     cobertura no pierde puntos. Si otro móvil cambia el marcador en medio, se para, se avisa y se enseña el real. */
  let Q = null;                                            // { mid, ai: lo que se ve, srv: lo último confirmado, items, running }
  const shown = m => (m && Q && Q.mid === m.id && Q.items.length && Q.ai ? { ...m, ai: Q.ai } : m);
  function buildCmds(k, sd, st, how) {
    const entry = { t: Date.now(), how: "manual", from: "otro móvil" }, srv = R.server(st);
    const fault = { k: "fault", entry: { ...entry, final: { w: null, k: "falta" } } };
    return k === "pt" ? [{ k: "pt", w: sd, how: "manual", entry: { ...entry, final: { w: sd, k: "punto" } } }]
      : k === "ace" ? [{ k: "pt", w: srv, how: "ace", ace: true, entry: { ...entry, final: { w: srv, k: "punto", ace: true } } }]
      : k === "fault" ? [fault]
      : k === "double" ? (st.serveN === 1 ? [fault, fault] : [fault])                // doble falta = las faltas que falten
      : k === "let" ? [{ k: "let", entry: { ...entry, final: { w: null, k: "let" } } }]
      : k === "how" ? [{ k: "log", entry: { t: Date.now(), how: "detalle", n: st.n, end: how, w: st.last && st.last.w, from: "otro móvil" } }]
      : [{ k: "undo" }];
  }
  function rerender(mid) {
    document.querySelectorAll(`#modal .lv[data-mid="${mid}"]`).forEach(x => { x.dataset.key = ""; });
    mountPanel(mid); if (window.TLCLive && TLCLive.refresh) TLCLive.refresh(); if (RM && RM.mid === mid) paintRemote(true);
  }
  document.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest("[data-lv]"); if (!b) return;
    const box = b.closest(".lv"), mid = box && box.dataset.mid, m = mid && getMatch(mid);
    if (!m || !isLive(m) || !canScore(m)) return;
    if (Q && Q.mid !== mid && Q.items.length) return toast("Aún se está guardando otro partido");
    if (!Q || Q.mid !== mid || !Q.items.length) Q = { mid, ai: m.ai, srv: m.ai, items: [], running: false };
    const k = b.dataset.lv, cmds = buildCmds(k, b.dataset.side, Q.ai.st, b.dataset.how);
    let pre = Q.ai;
    if (k !== "how") for (const c of cmds) { const x = step(pre, { ...c, base: undefined }); if (!x || x.stale) return toast(k === "undo" ? "No hay nada que deshacer" : "Ese partido ya ha terminado"); pre = x; }
    Q.ai = pre; Q.items.push({ k, cmds });
    if (navigator.vibrate) navigator.vibrate(12);
    if (k !== "how") speak({ ...m, ai: pre });
    mine = k === "pt" ? { mid, n: pre.st.n, at: Date.now() } : k === "how" ? null : mine;
    if (k === "how") toast("Apuntado");
    rerender(mid); run();
  });
  async function run() {
    if (!Q || Q.running) return; Q.running = true; const mid = Q.mid;
    while (Q && Q.mid === mid && Q.items.length) {
      const it = Q.items[0]; let d = null, cur = Q.srv.st;
      for (const c of it.cmds) { if (c.k !== "log") c.base = fp(cur); d = await commit(mid, c); if (!d || d.stale) break; cur = d.ai.st; }
      if (!Q || Q.mid !== mid) return;
      if (!d || d.stale) {
        const lost = Q.items.length; Q = null; rerender(mid);
        return toast(d && d.done ? "Este partido ya tiene el resultado guardado: no se toca"
          : d && d.stale ? `Otro móvil cambió el marcador: ${lost === 1 ? "tu último toque no se apuntó" : `tus ${lost} últimos toques no se apuntaron`}. Mira el marcador y sigue.`
          : `Sin conexión: ${lost === 1 ? "el último toque no se guardó" : `${lost} toques no se guardaron`}. Vuelve a apuntarlo${lost === 1 ? "" : "s"}.`);
      }
      Q.srv = d.ai; Q.items.shift();
    }
    if (Q && Q.mid === mid) { Q.running = false; rerender(mid); }
  }

  /* ---------------- Mando del jugador ----------------
     Si eres uno de los dos jugadores y el partido se lleva desde otro móvil (el que graba, p. ej. el de Pepe arriba),
     tu móvil te abre el mando: marcador grande, apuntar punto a punto y «Corregir marcador» (sets, juegos, puntos,
     quién saca y quién está en el lado del móvil que graba). Se abre solo una vez por partido; luego, con el botón de abajo. */
  let RM = null;
  const PTS = ["0", "15", "30", "40", "AD"];
  function myLive() {
    if (typeof S === "undefined" || !S.me || typeof Store === "undefined" || !Store.matches) return null;
    for (const [id, m0] of Object.entries(Store.matches)) {
      if (!isLive(m0)) continue;
      const m = getMatch(id);                                                      // los jugadores salen del calendario
      const ref = m0.ref && m0.ref.id;
      if (!m || (m.a !== S.me && m.b !== S.me && ref !== S.me)) continue;
      if (m0.live && m0.live.on && m0.live.host === S.me) continue;              // este móvil es el que graba
      if (Date.now() - (m0.ai.at || 0) > 3 * 3600 * 1000) continue;              // un directo olvidado de hace horas
      return { id, auto: !ref || ref === S.me };                                 // si lo lleva otro árbitro, el jugador no se lo abre solo
    }
    return null;
  }
  function openRemote(mid, opt = {}) {
    closeRemote();
    const el = document.createElement("div"); el.id = "tlc-remote"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Mando del partido");
    document.body.appendChild(el); document.body.classList.add("rm-on");
    RM = { mid, el, key: "", draft: null, setup: !!opt.setup };
    el.innerHTML = `<div class="rm"><header class="rm-top"><button class="rm-x" data-rm="close" aria-label="Cerrar">‹</button>
      <div class="rm-t"><b>Mando del partido</b><span class="rm-role"></span></div></header>
      <div class="lv rm-lv" data-mid="${mid}"></div><div class="rm-acts"></div><div class="rm-ed" hidden></div></div>`;
    paintRemote(); RM.t = setInterval(paintRemote, 700);
    try { sessionStorage.setItem("tlc_rm_" + mid, "1"); } catch (_) {}
  }
  function closeRemote() { if (!RM) return; clearInterval(RM.t); RM.el.remove(); document.body.classList.remove("rm-on"); RM = null; pill(); }
  function paintRemote(force) {
    if (!RM) return;
    const m = shown(getMatch(RM.mid));
    if (RM.setup && !isLive(m)) {                          // árbitro de un partido que nadie ha empezado: quién saca primero
      if (RM.key === "setup") return; RM.key = "setup";
      RM.el.querySelector(".rm-role").innerHTML = `${esc(nm(m.a))} vs ${esc(nm(m.b))} · sin cámara, solo marcador`;
      RM.el.querySelector(".rm-lv").innerHTML = `<div class="rm-setup"><b>¿Quién saca primero?</b>${["a", "b"].map(sd => `<button class="lv-pt" data-rs="${sd}" style="--c:${col(m[sd])}">${esc(nm(m[sd]))}</button>`).join("")}<p>Tú llevarás el marcador como árbitro. Los demás lo ven en directo y los jugadores pueden corregirlo.</p></div>`;
      RM.el.querySelector(".rm-acts").innerHTML = ""; return;
    }
    RM.setup = false;
    if (isLive(m) && !canScore(m)) { closeRemote(); return toast(m.ref && m.ref.id ? `${refName(m)} lleva ahora el marcador` : "Ya no puedes llevar este marcador"); }
    if (!isLive(m) && !RM.setup) { closeRemote(); return toast(m && (m.status === "done" || (m.ai && m.ai.st && m.ai.st.done)) ? "Partido terminado" : "El partido ya no está en directo"); }
    const pend = Q && Q.mid === RM.mid ? Q.items.length : 0, key = `${m.ai.rev}|${canScore(m)}|${pend}`;
    if (force || key !== RM.key) {
      RM.key = key; const lvEl = RM.el.querySelector(".rm-lv"); lvEl.innerHTML = panelHTML(m, { lean: true }); lvEl.classList.toggle("pending", !!pend);
      const watch = window.TLCLive && TLCLive.liveOn && TLCLive.liveOn(m), ref = refName(m);
      RM.el.querySelector(".rm-role").innerHTML = `<span class="livedot"></span> ${isRef(m) ? "Eres el árbitro" : plays(m) ? "Tú juegas" : "Organizador"}${ref && !isRef(m) ? ` · árbitro: ${esc(ref)}` : ""} · lo ven todos al momento`;
      RM.el.querySelector(".rm-acts").innerHTML = `<button data-rm="edit">✏️ Corregir marcador</button>${watch ? `<button data-rm="watch">📺 Ver el directo</button>` : ""}${isRef(m) ? `<button data-rm="unref">Dejar de arbitrar</button>` : ""}${window.speechSynthesis ? `<button data-rm="voice" aria-pressed="${voiceOn()}">${voiceOn() ? "🔊 Cantando el marcador" : "🔈 Cantar el marcador"}</button>` : ""}`;
      if (RM.draft && RM.draft.base !== fp(getMatch(RM.mid).ai.st)) { RM.draft = null; paintEdit(); toast("Otro móvil cambió el marcador: vuelve a corregir si hace falta"); }
    }
  }
  /* --- Corregir marcador --- */
  function startEdit() {
    const m = getMatch(RM.mid), st = m.ai.st;
    RM.draft = { base: fp(st), sets: st.sets.filter(x => !x.st).map(x => ({ a: x.a, b: x.b })), cur: { ...st.cur }, game: { ...st.game }, server: R.server(st), near: st.near };
    paintEdit();
    const box = RM.el.querySelector(".rm-ed"); if (box && box.scrollIntoView) box.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function draftMode(d) { const w = d.sets.reduce((o, x) => (o[x.a > x.b ? "a" : "b"]++, o), { a: 0, b: 0 }); return w.a === 1 && w.b === 1 ? "stb" : d.cur.a === 6 && d.cur.b === 6 ? "tb" : "game"; }
  function paintEdit(err = "") {
    const box = RM && RM.el.querySelector(".rm-ed"); if (!box) return;
    const d = RM.draft; box.hidden = !d; if (!d) { box.innerHTML = ""; return; }
    const m = getMatch(RM.mid), N = sd => esc(String(nm(m[sd])).split(" ")[0]), mode = draftMode(d);
    const step = (path, v, max) => `<span class="rm-st"><button data-ed="dec" data-p="${path}" ${v <= 0 ? "disabled" : ""}>−</button><b>${v}</b><button data-ed="inc" data-p="${path}" data-max="${max}" ${v >= max ? "disabled" : ""}>+</button></span>`;
    const pair = (lbl, o, base, max) => `<div class="rm-row"><span class="rm-l">${lbl}</span>${["a", "b"].map(sd => `<div class="rm-c"><small>${N(sd)}</small>${step(`${base}.${sd}`, o[sd], max)}</div>`).join("")}</div>`;
    const who = (k, lbl) => `<div class="rm-row"><span class="rm-l">${lbl}</span>${["a", "b"].map(sd => `<button class="rm-who" data-ed="${k}" data-sd="${sd}" aria-pressed="${d[k] === sd}" style="--c:${col(m[sd])}">${N(sd)}</button>`).join("")}</div>`;
    const pts = mode === "game"
      ? `<div class="rm-row"><span class="rm-l">Puntos</span>${["a", "b"].map(sd => `<div class="rm-c"><small>${N(sd)}</small><div class="rm-seg">${PTS.map((p, k) => `<button data-ed="pt" data-sd="${sd}" data-v="${k}" aria-pressed="${d.game[sd] === k}">${p}</button>`).join("")}</div></div>`).join("")}</div>`
      : pair(mode === "stb" ? "Super tie-break" : "Tie-break", d.game, "game", 30);
    box.innerHTML = `<h4>Corregir marcador</h4>
      ${d.sets.map((x, k) => pair(`Set ${k + 1} (acabado)`, x, `sets.${k}`, 7) + `<button class="rm-del" data-ed="delset" data-k="${k}">Quitar set ${k + 1}</button>`).join("")}
      ${d.sets.length < 2 ? `<button class="rm-add" data-ed="addset">+ Añadir un set acabado</button>` : ""}
      ${mode === "stb" ? "" : pair(`Juegos del set ${d.sets.length + 1}`, d.cur, "cur", 7)}
      ${pts}${who("server", "Saca")}${who("near", "Lado del móvil que graba")}
      ${err ? `<p class="rm-err">${esc(err)}</p>` : ""}
      <div class="rm-btns"><button data-ed="cancel">Cancelar</button><button class="rm-ok" data-ed="save">Guardar</button></div>`;
  }
  async function editAct(b) {
    const d = RM.draft, k = b.dataset.ed;
    if (k === "cancel") { RM.draft = null; return paintEdit(); }
    if (k === "inc" || k === "dec") {
      const [o, x, y] = b.dataset.p.split("."), obj = o === "sets" ? d.sets[+x] : d[o], key = o === "sets" ? y : x;
      obj[key] = Math.max(0, Math.min(+(b.dataset.max || 99), obj[key] + (k === "inc" ? 1 : -1)));
      if (draftMode(d) === "game") ["a", "b"].forEach(sd => (d.game[sd] = Math.min(d.game[sd], 4)));
      return paintEdit();
    }
    if (k === "pt") { d.game[b.dataset.sd] = +b.dataset.v; const o = R.O(b.dataset.sd); if (+b.dataset.v === 4) d.game[o] = 3; else if (d.game[o] === 4) d.game[o] = 3; return paintEdit(); }
    if (k === "server" || k === "near") { d[k] = b.dataset.sd; return paintEdit(); }
    if (k === "addset") { d.sets.push({ a: 6, b: 4 }); return paintEdit(); }
    if (k === "delset") { d.sets.splice(+b.dataset.k, 1); return paintEdit(); }
    if (k === "save") {
      const m = getMatch(RM.mid), to = { sets: d.sets, cur: draftMode(d) === "stb" ? { a: 0, b: 0 } : d.cur, game: d.game, server: d.server, near: d.near };
      try { R.edit(m.ai.st, to); } catch (e) { return paintEdit(e.message); }
      b.disabled = true;
      const r = await commit(RM.mid, { k: "edit", base: d.base, to, entry: { t: Date.now(), how: "corregido", from: "mando", final: { k: "edit" } } });
      if (!RM) return;
      if (r && r.stale) { RM.draft = null; paintEdit(); paintRemote(true); return toast("Mientras corregías, otro móvil apuntó un punto. Revisa el marcador."); }
      if (!r) { b.disabled = false; return paintEdit("No se pudo guardar. Revisa la conexión."); }
      RM.draft = null; paintEdit(); paintRemote(true); toast("Marcador corregido");
    }
  }
  /* Línea de árbitro y botones (ficha del partido y Match Center) */
  function refBar(m, id) {
    if (!me() || (typeof result === "function" && result(m)) || (m.ai && m.ai.st && m.ai.st.done)) return "";
    const ref = refName(m);
    if (!isLive(m)) return m.status === "live" || (m.sets && m.sets.length) ? "" : `<button class="btn ghost mc-cta" data-ref-start="${id}">🧑‍⚖️ Llevar el marcador (árbitro)</button>`;   // ya se lleva con el marcador clásico: no se ofrece
    if (isRef(m)) return `<button class="btn ghost mc-cta" data-rm-open="${id}">🧑‍⚖️ Eres el árbitro · abrir el mando</button>`;
    if (plays(m) || isAdmin()) return ref ? `<p class="rf-line">🧑‍⚖️ Árbitro: <b>${esc(ref)}</b></p>` : "";
    return `${ref ? `<p class="rf-line">🧑‍⚖️ Árbitro: <b>${esc(ref)}</b></p>` : ""}<button class="btn ghost mc-cta" data-ref-claim="${id}">🧑‍⚖️ ${ref ? "Relevar al árbitro" : "Hacerme árbitro"}</button>`;
  }
  /* Botón flotante y apertura automática (una vez por partido) */
  function pill() {
    let p = document.getElementById("tlc-rm-pill");
    const hit = !RM && !document.getElementById("ai-live") && !document.getElementById("tlc-mc") ? myLive() : null, mid = hit && hit.id;
    if (!mid) { if (p) p.remove(); return; }
    if (!p) { p = document.createElement("button"); p.id = "tlc-rm-pill"; document.body.appendChild(p); }
    p.dataset.rmOpen = mid; p.innerHTML = `<span class="livedot"></span> ${isRef(getMatch(mid)) ? "Eres el árbitro" : "Estás jugando"} · <b>Mando</b>`;
    let seen = false; try { seen = !!sessionStorage.getItem("tlc_rm_" + mid); } catch (_) {}
    if (hit.auto && !seen && !document.body.classList.contains("mo")) openRemote(mid);
  }
  setInterval(pill, 3000); setTimeout(pill, 1500);
  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-rm],[data-rm-open],[data-ed],[data-ref-start],[data-ref-claim],[data-rs]"); if (!t) return;
    if (t.dataset.rmOpen) return openRemote(t.dataset.rmOpen);
    if (t.dataset.refStart) { e.preventDefault(); if (typeof closeModal === "function") closeModal(); return openRemote(t.dataset.refStart, { setup: true }); }
    if (t.dataset.refClaim) {
      e.preventDefault(); const mid = t.dataset.refClaim, m = getMatch(mid);
      if (m.ref && m.ref.id && m.ref.id !== me() && t.dataset.sure !== "1") { t.dataset.sure = "1"; t.textContent = `Lo lleva ${refName(m)}: toca otra vez para relevarle`; return; }
      return claimRef(mid).then(d => { if (!d) return toast("No se pudo. Revisa la conexión."); if (typeof closeModal === "function") closeModal(); toast("Ahora llevas tú el marcador"); openRemote(mid); });
    }
    if (!RM) return;
    if (t.dataset.rs) { t.disabled = true; return startAsRef(RM.mid, t.dataset.rs).then(d => {
      if (d && d.stale) { closeRemote(); return toast(d.done ? "Este partido ya tiene el resultado guardado" : "Este partido ya se está llevando con «Llevar el marcador»: sigue desde ahí"); }
      if (!d) { t.disabled = false; return toast("No se pudo empezar. Revisa la conexión."); } RM.key = ""; paintRemote(true); }); }
    if (t.dataset.rm === "unref") return dropRef(RM.mid).then(() => { toast("Ya no eres el árbitro"); closeRemote(); });
    if (t.dataset.ed) return editAct(t);
    if (t.dataset.rm === "close") return closeRemote();
    if (t.dataset.rm === "voice") { try { localStorage.setItem(VOICE_K, voiceOn() ? "0" : "1"); } catch (_) {} if (voiceOn()) { const u = new SpeechSynthesisUtterance("Cantaré el marcador"); u.lang = "es-ES"; speechSynthesis.speak(u); } return paintRemote(true); }
    if (t.dataset.rm === "edit") return RM.draft ? (RM.draft = null, paintEdit()) : startEdit();
    if (t.dataset.rm === "watch") { const mid = RM.mid; closeRemote(); return window.TLCLive && TLCLive.openCenter(mid); }
  });

  /* ---------------- Un solo punto de enganche con la ficha del partido ----------------
     Los módulos registran lo que quieren añadir arriba de la ficha (ver en directo, retransmitir, Marcador IA). */
  const hooks = [];
  hooks.push((m, id) => refBar(m, id));                   // árbitro: llevar o relevar el marcador
  let sheetT = 0;
  const prevOpen = window.openMatch;
  window.openMatch = function (id) {
    const r = prevOpen.apply(this, arguments);
    try {
      const m = getMatch(id), body = document.querySelector("#modal .sheet-body");
      if (body && m && m.a && m.b) {
        const top = hooks.map(h => { try { return h(m, id) || ""; } catch (e) { console.error(e); return ""; } }).join("");
        if (top) body.insertAdjacentHTML("afterbegin", `<div class="sheet-live">${top}</div>`);
        mountPanel(id);
        clearInterval(sheetT);
        sheetT = setInterval(() => { if (!document.querySelector("#modal .sheet-body")) return clearInterval(sheetT); mountPanel(id); }, 700);
      }
    } catch (e) { console.error(e); }
    return r;
  };
  // «Seguir marcador en directo» en un partido que lleva este marcador: abre la ficha con el marcador compartido
  const prevScorer = window.openScorer;
  if (prevScorer) window.openScorer = function (id) { if (isLive(getMatch(id))) return window.openMatch(id); return prevScorer.apply(this, arguments); };

  /* Repeticiones: APAGADAS en la primera versión. Un solo interruptor para el móvil que graba (ai-live.js) y los que miran (tlc-live.js). */
  const REPLAYS = false;
  window.TLCScore = { ...core, REPLAYS, patch, commit, isAdmin, plays, canScore, scoreRows, chips, lastText, panelHTML, openRemote, refBar, isRef, refName, sheet: fn => hooks.push(fn) };
})(typeof self !== "undefined" ? self : this);
