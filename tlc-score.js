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

  /* cmd: {k:"init", st} | {k:"pt", w, how, ace} | {k:"fault"} | {k:"let"} | {k:"undo"} | {k:"log"}; cmd.entry = registro opcional.
     cmd.base = huella del marcador que veía quien lo apunta (fp). Si al guardar el marcador ya es otro, alguien se adelantó
     (los dos jugadores apuntando el mismo punto, o dos «Deshacer»): no se aplica dos veces → { stale: true, ai }.
     Devuelve el nuevo m.ai, o null si no hay nada que hacer (deshacer sin historial, partido acabado). */
  const fp = st => (st ? `${st.n}.${st.serveN}.${(st.sets || []).length}` : "");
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
      n.st = cmd.k === "fault" ? R.fault(before) : cmd.k === "let" ? R.letServe(before) : R.point(before, cmd.w, { how: cmd.how || "", ace: !!cmd.ace });
      if (n.st.near !== before.near && !n.st.done) n.cho = n.st.n;                       // cambio de lado
      if (n.st.n > before.n) n.pts.push(n.st.last.w + before.sets.length + R.server(before));
    }
    if (cmd.entry) { n.log.push({ ...cmd.entry, n: n.st.n, by: by || "" }); if (n.log.length > MAX_LOG) n.log = n.log.slice(-MAX_LOG); }
    n.v = 1; n.rev = (ai.rev || 0) + 1; n.at = Date.now();
    return n;
  }
  const isLive = m => !!(m && m.ai && m.ai.st && !m.ai.st.done && m.status === "live");
  const core = { step, isLive, fp };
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
          const snap = await t.get(ref), cur = snap.exists ? snap.data() : {}, d = fn(cur);
          if (d && d !== cur) { d.updated = Date.now(); t.set(ref, d); }
          return d;
        });
        if (d) { Store.matches[mid] = d; Store.bump(); }
        return d || null;
      } catch (e) { console.warn("Partido: sin transacción, se guarda directo", e); }
    }
    const cur = JSON.parse(JSON.stringify(Store.matches[mid] || {})), d = fn(cur);
    if (!d) return null;
    if (d === cur) return d;
    return (await Store.setMatch(mid, d)) ? d : null;
  }
  /* Devuelve el doc guardado · null si falló · { stale: true, ai } si otro móvil ya lo había cambiado (no se aplica) */
  async function commit(mid, cmd) {
    const by = (typeof S !== "undefined" && S.me) || "";
    let stale = null;
    const d = await patch(mid, cur => {
      stale = null;                                        // la transacción puede repetirse: se decide con el último doc leído
      if (cmd.k === "init") return isLive(cur) ? cur : docOf(cur, step({ rev: (cur.ai && cur.ai.rev) || 0 }, cmd, by), mid);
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
  const canScore = m => isAdmin() || plays(m);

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

  /* ---------------- Panel en la ficha del partido ----------------
     Todos ven el marcador en directo. Los dos jugadores, y el organizador, pueden apuntar o corregir. */
  /* Apuntar: punto, falta, doble falta, ace, let y deshacer. Tras un punto apuntado aquí, «¿cómo acabó?»
     (ganador, error, fuera, red): no cambia el marcador, pero queda en el registro y la IA aprende de ello. */
  const HOW = [["ganador", "Ganador"], ["error", "Error"], ["fuera", "Fuera"], ["red", "Red"]];
  let mine = null;                                         // último punto apuntado desde este móvil: {mid, n, at}
  function panelHTML(m, opt = {}) {
    const cho = m.ai.cho === m.ai.st.n, c = chips(m), last = lastText(m), st = m.ai.st;
    const ask = mine && mine.mid === m.id && mine.n === st.n && Date.now() - mine.at < 20000 && st.last && st.last.w && !st.last.df && st.last.how !== "ace";
    const ed = canScore(m) ? `<div class="lv-pts">${["a", "b"].map(sd => `<button class="lv-pt" data-lv="pt" data-side="${sd}" style="--c:${col(m[sd])}">Punto ${esc(nm(m[sd]))}</button>`).join("")}</div>
      <div class="lv-row"><button data-lv="fault">Falta</button><button data-lv="double">Doble falta</button><button data-lv="ace">Ace</button><button data-lv="let">Let</button><button data-lv="undo">↩</button></div>
      ${ask ? `<div class="lv-how"><span>¿Cómo acabó?</span>${HOW.map(([k, l]) => `<button data-lv="how" data-how="${k}">${l}</button>`).join("")}</div>` : ""}` : "";
    if (opt.lean) return `${scoreRows(m)}${c.length ? `<div class="lv-chips">${c.map(x => `<em>${esc(x)}</em>`).join("")}</div>` : ""}${ed}${last ? `<p class="lv-last">${last}</p>` : ""}`;
    return `<div class="lv-head"><span class="livedot"></span> Marcador en directo</div>${scoreRows(m)}
      ${c.length ? `<div class="lv-chips">${c.map(x => `<em>${esc(x)}</em>`).join("")}</div>` : ""}
      ${cho ? `<div class="lv-cho">🔄 Cambio de lado · así va el partido</div>` : ""}${ed}${last ? `<p class="lv-last">${last}</p>` : ""}
      <details class="lv-stats"${cho ? " open" : ""}><summary>Estadísticas del partido</summary>${window.TLCStats ? TLCStats.html(m, m.ai) : ""}</details>`;
  }
  function mountPanel(id) {
    const body = document.querySelector("#modal .sheet-body"); if (!body) return;
    const m = getMatch(id); let box = body.querySelector(".lv");
    if (!isLive(m)) { if (box) box.remove(); return; }
    body.querySelectorAll('[data-act="live"]').forEach(x => x.remove());     // el marcador manual por juegos: este lo sustituye
    if (!box) { box = document.createElement("div"); box.className = "lv"; box.dataset.mid = id; const top = body.querySelector(".sheet-live"); top ? top.after(box) : body.prepend(box); }
    const key = `${m.ai.rev}|${canScore(m)}`;
    if (box.dataset.key === key) return;
    const wasOpen = !!box.querySelector("details[open]"), cho = m.ai.cho === m.ai.st.n;
    box.innerHTML = panelHTML(m); box.dataset.key = key;
    if (wasOpen && !cho) { const d = box.querySelector("details"); if (d) d.open = true; }
  }
  document.addEventListener("click", async e => {
    const b = e.target.closest && e.target.closest("[data-lv]"); if (!b) return;
    const box = b.closest(".lv"), mid = box && box.dataset.mid, m = mid && getMatch(mid);
    if (!m || !isLive(m) || !canScore(m) || box.classList.contains("busy")) return;
    const k = b.dataset.lv, sd = b.dataset.side, st = m.ai.st, entry = { t: Date.now(), how: "manual", from: "otro móvil" };
    const fault = { k: "fault", entry: { ...entry, final: { w: null, k: "falta" } } }, srv = R.server(st);
    const cmds = k === "pt" ? [{ k: "pt", w: sd, how: "manual", entry: { ...entry, final: { w: sd, k: "punto" } } }]
      : k === "ace" ? [{ k: "pt", w: srv, how: "ace", ace: true, entry: { ...entry, final: { w: srv, k: "punto", ace: true } } }]
      : k === "fault" ? [fault]
      : k === "double" ? (st.serveN === 1 ? [fault, fault] : [fault])              // doble falta = las dos faltas que falten
      : k === "let" ? [{ k: "let", entry: { ...entry, final: { w: null, k: "let" } } }]
      : k === "how" ? [{ k: "log", entry: { t: Date.now(), how: "detalle", n: st.n, end: b.dataset.how, w: st.last && st.last.w, from: "otro móvil" } }]
      : [{ k: "undo" }];
    box.classList.add("busy");
    let d = null, cur = st;
    for (const c of cmds) { if (c.k !== "log") c.base = fp(cur); d = await commit(mid, c); if (!d || d.stale) break; cur = d.ai.st; }
    box.classList.remove("busy");
    if (d && d.stale) { box.dataset.key = ""; mountPanel(mid); if (window.TLCLive && TLCLive.refresh) TLCLive.refresh(); return toast(k === "undo" ? "Ya lo había deshecho otro móvil" : "Otro móvil acaba de apuntar ese punto: revisa el marcador"); }
    if (!d) return toast(k === "undo" ? "No hay nada que deshacer" : "No se pudo apuntar. Revisa la conexión.");
    if (navigator.vibrate) navigator.vibrate(12);
    mine = k === "pt" ? { mid, n: d.ai.st.n, at: Date.now() } : k === "how" ? null : mine;
    if (k === "how") toast("Apuntado, gracias");
    box.dataset.key = ""; mountPanel(mid); if (window.TLCLive && TLCLive.refresh) TLCLive.refresh();
  });

  /* ---------------- Un solo punto de enganche con la ficha del partido ----------------
     Los módulos registran lo que quieren añadir arriba de la ficha (ver en directo, retransmitir, Marcador IA). */
  const hooks = [];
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
  window.TLCScore = { ...core, REPLAYS, patch, commit, isAdmin, plays, canScore, scoreRows, chips, lastText, panelHTML, sheet: fn => hooks.push(fn) };
})(typeof self !== "undefined" ? self : this);
