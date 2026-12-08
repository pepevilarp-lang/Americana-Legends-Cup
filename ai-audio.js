/* =====================================================================
   TLC · Lo que se oye en la pista (todo dentro del móvil: no se graba ni se envía)
   ---------------------------------------------------------------------
   1. Golpes por sonido: el impacto de la raqueta es un «pop» agudo y corto.
      Sirve para saber que el punto sigue vivo aunque la cámara pierda la bola.
   2. Lo que cantan los jugadores, en castellano y en catalán (reconocedor de voz
      Vosk, sin conexión y con vocabulario cerrado de tenis): «quince–treinta» /
      «quinze–trenta», «iguales» / «iguals», «ventaja» / «avantatge», «juego» /
      «joc», «fuera» / «fora», «falta», «segunda» / «segona», «doble falta», «let».
      Si alguien canta el marcador, eso dice quién ganó el punto: se compara
      con el marcador que saldría si lo gana uno u otro.
   3. combine(): junta lo que vio la cámara con lo que se oyó.
   Núcleo puro (Node, pruebas) + parte de navegador (micrófono y Vosk).
   ===================================================================== */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./ai-rules.js"));
  else root.TLCAudio = factory(root.TLCRules);
})(typeof self !== "undefined" ? self : this, function (R) {
  "use strict";

  /* ---------- 1. Golpes por sonido ---------- */
  // filtro biquad (RBJ): paso alto 1,5 kHz y paso bajo 8 kHz, dos veces cada uno (como un Butterworth de 4.º orden)
  function biquad(type, f, sr, q = Math.SQRT1_2) {
    const w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q);
    const b = type === "hp" ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [(1 - c) / 2, 1 - c, (1 - c) / 2];
    const a0 = 1 + al, a = [-2 * c / a0, (1 - al) / a0]; const bb = b.map(v => v / a0);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    return x => { const y = bb[0] * x + bb[1] * x1 + bb[2] * x2 - a[0] * y1 - a[1] * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
  }
  /* Detector en tiempo real. push(muestras) → [{t (s), db}] con los golpes encontrados.
     Medido con vídeos de la liga: el jugador cercano sale siempre (> 24 dB sobre el fondo);
     el lejano, más flojo y con alguna falsa alarma. */
  class HitDetector {
    constructor(sr, opt = {}) {
      this.sr = sr; this.hop = Math.round(sr * 0.005);
      this.f = [biquad("hp", 1500, sr), biquad("hp", 1500, sr), biquad("lp", 8000, sr), biquad("lp", 8000, sr)];
      this.min = opt.min || 12; this.rise = opt.rise || 6; this.gap = opt.gap || 0.35;
      this.acc = 0; this.n = 0; this.k = 0; this.le = []; this.base = -60; this.last = -1e9; this.cand = null;
    }
    push(x) {
      const out = [];
      for (let j = 0; j < x.length; j++) {
        let v = x[j]; for (const f of this.f) v = f(v);
        this.acc += v * v; this.n++;
        if (this.n < this.hop) continue;
        const db = 10 * Math.log10(this.acc / this.n + 1e-12); this.acc = 0; this.n = 0;
        const k = this.k++, le = this.le; le.push(db); if (le.length > 400) le.shift();
        if (k % 10 === 0 && le.length > 20) { const s = le.slice().sort((p, q) => p - q); this.base = s[s.length >> 1]; }   // ruido de fondo: mediana de 2 s
        const on = db - this.base, rise = le.length > 3 ? db - le[le.length - 4] : 0, t = k * 0.005;
        if (this.cand) {
          // se queda con el impacto más fuerte en 0,25 s (a veces un ruido previo arranca antes que el golpe)
          if (on > this.cand.db && (rise > this.rise || t - this.cand.t < 0.03)) { this.cand.db = on; this.cand.t = t; }
          if (t - this.cand.t0 >= 0.25) { if (this.cand.t - this.last >= this.gap) { out.push({ t: +this.cand.t.toFixed(3), db: +this.cand.db.toFixed(1) }); this.last = this.cand.t; } this.cand = null; }
        } else if (on >= this.min && rise > this.rise && t - this.last >= this.gap) this.cand = { t0: t, t, db: on };
      }
      return out;
    }
  }

  /* ---------- 2. Lo que se canta (castellano y catalán) ---------- */
  const NUM = { cero: 0, nada: 0, love: 0, quince: 15, treinta: 30, cuarenta: 40, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14 };
  const KEY = ["iguales", "todos", "ventaja", "juego", "set", "fuera", "out", "falta", "segunda", "doble", "let", "red", "saque", "resto", "dentro", "buena", "vamos", "punto"];
  // catalán → la palabra equivalente que entiende parse()
  const CA = { zero: "cero", res: "nada", quinze: "quince", trenta: "treinta", quaranta: "cuarenta", un: "uno", dues: "dos", quatre: "cuatro", cinc: "cinco", sis: "seis", vuit: "ocho", nou: "nueve", deu: "diez", onze: "once", dotze: "doce", tretze: "trece", catorze: "catorce",
    iguals: "iguales", tots: "todos", avantatge: "ventaja", joc: "juego", fora: "fuera", segona: "segunda", servei: "saque", resta: "resto", xarxa: "red", dins: "dentro", bona: "buena", vinga: "vamos", punt: "punto", per: "para" };
  const EXTRA = { es: ["para", "al", "a", "mi", "tu"], ca: ["a", "al", "el"] };
  /* Vocabulario de cada reconocedor (+ nombres de los jugadores, si el modelo los conoce) */
  function grammar(lang, names = []) {
    const base = lang === "ca" ? Object.keys(CA).concat(["dos", "tres", "set", "falta", "doble", "let", "out", "una"]) : Object.keys(NUM).concat(KEY);
    return [...new Set(base.concat(EXTRA[lang] || [], names))].concat("[unk]");
  }
  const GRAMMAR = grammar("es");
  const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zñ ]/g, " ").split(/\s+/).filter(Boolean).map(w => CA[w] || w);
  /* texto → pistas. names: { a: ["marcos"], b: ["joan"] } para «ventaja Marcos» */
  function parse(text, names = {}) {
    const w0 = norm(text), plain = w0.filter(x => x in NUM).length;     // «set» en catalán es 7 si va con otro número
    const w = w0.map(x => (x === "set" && plain === 1 ? "siete" : x)), has = k => w.includes(k), nums = w.filter(x => x in NUM).map(x => NUM[x]);
    const c = { text: String(text || "").toLowerCase().replace(/\[unk\]/g, "").replace(/\s+/g, " ").trim() };   // tal cual se oyó, para mostrarlo
    if (nums.length >= 2) c.pair = nums.slice(0, 2);
    else if (nums.length === 1 && (has("iguales") || has("todos"))) c.pair = [nums[0], nums[0]];
    else if (nums.length === 1 && nums[0] > 0 && has("nada")) c.pair = [nums[0], 0];
    if (has("iguales") && !c.pair) c.deuce = true;
    if (has("ventaja")) { c.adv = has("saque") ? "srv" : has("resto") ? "rcv" : null; for (const sd of ["a", "b"]) if ((names[sd] || []).some(n => has(n))) c.adv = sd; }
    if (has("juego") || has("set")) c.game = true;
    if (has("fuera") || has("out")) c.out = true;
    if (has("doble")) c.double = true;
    else if (has("falta")) c.fault = true;
    if (has("segunda")) c.second = true;
    if (has("let") || (has("red") && !c.pair)) c.let = true;
    return c;
  }
  const isScore = c => !!(c.pair || c.deuce || c.adv !== undefined || c.game);
  /* ¿Cuadra lo cantado con el marcador que queda si gana w? (el que saca se canta primero) */
  function fits(before, w, c) {
    const after = R.point(before, w), srv = R.server(before), rcv = R.O(srv);
    const gameOver = after.n > before.n && (after.mode !== before.mode || after.sets.length !== before.sets.length || after.cur.a + after.cur.b !== before.cur.a + before.cur.b || after.done);
    if (c.game) return gameOver;
    if (gameOver) return false;
    if (after.mode === "tb" || after.mode === "stb") {
      if (!c.pair) return false;
      const s = R.server(after) === srv ? [after.game[srv], after.game[rcv]] : [after.game[rcv], after.game[srv]];
      return { strict: c.pair[0] === s[0] && c.pair[1] === s[1], loose: c.pair[0] === s[1] && c.pair[1] === s[0] };
    }
    const L = R.label(after);
    if (c.adv !== undefined) {
      if (L.txt !== "Ventaja") return false;
      const who = L[srv] === "AD" ? srv : rcv;
      return c.adv === null ? true : c.adv === "srv" ? who === srv : c.adv === "rcv" ? who === rcv : who === c.adv;
    }
    if (c.deuce) return L.a === "40" && L.b === "40";
    if (c.pair) {
      const v = s => (L[s] === "AD" ? -1 : +L[s]);
      const s = [v(srv), v(rcv)];
      return { strict: c.pair[0] === s[0] && c.pair[1] === s[1], loose: c.pair[0] === s[1] && c.pair[1] === s[0] };
    }
    return false;
  }
  /* Quién ganó según lo cantado: "a" | "b" | null (si no cuadra o cuadra con los dos) */
  function whoByCall(before, c) {
    if (!c || !isScore(c) || before.done) return null;
    const r = { a: fits(before, "a", c), b: fits(before, "b", c) };
    const ok = (x, k) => (typeof x === "object" ? x[k] : !!x);
    for (const k of ["strict", "loose"]) {
      const A = ok(r.a, k), B = ok(r.b, k);
      if (A !== B) return A ? "a" : "b";
      if (A && B) return null;
    }
    return null;
  }

  /* ¿Lo cantado es el marcador que ya hay? (p. ej. el que saca lo repite antes de sacar) */
  function sameAsNow(st, c) {
    if (!c || !isScore(c) || st.done) return false;
    const srv = R.server(st), rcv = R.O(srv);
    if (st.mode !== "game") return !!c.pair && ((c.pair[0] === st.game[srv] && c.pair[1] === st.game[rcv]) || (c.pair[0] === st.game[rcv] && c.pair[1] === st.game[srv]));
    const L = R.label(st);
    if (c.game) return st.game.a + st.game.b === 0;
    if (c.deuce) return L.txt === "Iguales" || L.txt === "Punto de oro";
    if (c.adv !== undefined) return L.txt === "Ventaja" && (c.adv === null || (c.adv === "srv" ? L[srv] === "AD" : c.adv === "rcv" ? L[rcv] === "AD" : L[c.adv] === "AD"));
    if (c.pair) { const v = s => (L[s] === "AD" ? -1 : +L[s]); return (c.pair[0] === v(srv) && c.pair[1] === v(rcv)) || (c.pair[0] === v(rcv) && c.pair[1] === v(srv)); }
    return false;
  }

  /* ---------- 3. Juntar cámara y oído ----------
     pred: lo que propone la cámara {w, kind, conf, why} · cues: pistas oídas tras el punto
     ctx: { before (marcador antes del punto), hitter ("a"|"b" del último golpe visto, si se sabe), sameHalf (vuelve a sacar desde el mismo lado) }
     Lo cantado manda: en el tenis entre amigos el marcador lo cantan los jugadores. */
  function combine(pred, cues, ctx) {
    const p = Object.assign({ w: null, kind: "punto", conf: "baja", why: "" }, pred || {});
    const st = ctx.before, said = (cues || []).map(c => c.text).filter(Boolean).join(" · ");
    // lo cantado (puede llegar de los dos reconocedores): si apuntan a ganadores distintos, no se decide por la voz
    const sure = (cues || []).some(c => isScore(c) && c.sure !== false);
    const calls = (cues || []).filter(c => isScore(c) && (!sure || c.sure !== false)).map(c => ({ c, w: whoByCall(st, c) })).filter(x => x.w);
    const ws = [...new Set(calls.map(x => x.w))], one = ws.length === 1 ? calls[calls.length - 1] : null;
    const last = one && one.c, w = one && one.w;
    const faultish = p.kind === "falta" || p.kind === "falta?";
    const any = k => (cues || []).some(c => c[k]);
    if (w) {
      const doubt = last.sure === false || st.mode !== "game";   // en el tie-break cada uno canta los números en un orden
      if (!p.w && !faultish || p.w === w) return { w, kind: "punto", conf: doubt && p.w !== w ? "media" : "alta", why: `Han cantado «${last.text}»` };
      return { w, kind: "punto", conf: "media", why: `Han cantado «${last.text}» (la cámara veía otra cosa)` };
    }
    if (any("double") && st.serveN === 2) return { w: null, kind: "falta", conf: "alta", why: "Han dicho «doble falta»" };
    if (any("second") || ctx.sameHalf) {
      const why = any("second") ? "Han dicho «segunda»" : "Vuelve a sacar desde el mismo lado";
      if (st.serveN === 1) return { w: null, kind: "falta", conf: faultish || (any("second") && ctx.sameHalf) ? "alta" : "media", why: `${why}: el primero fue falta` };
    }
    if (any("let")) return { w: null, kind: "let", conf: "media", why: "Han dicho «let»" };
    if (any("fault")) return { w: null, kind: "falta", conf: faultish ? "alta" : "media", why: "Han dicho «falta»" };
    if (any("out")) {
      if (faultish) return Object.assign(p, { conf: "alta", why: `${p.why} · han dicho «fuera»` });
      if (ctx.hitter) { const o = R.O(ctx.hitter); return { w: o, kind: "punto", conf: p.w === o ? "alta" : "media", why: "Han dicho «fuera» tras el último golpe" }; }
    }
    if (said && !p.why.includes("«")) p.why = p.why ? `${p.why} · oído: «${said}»` : `Oído: «${said}»`;
    return p;
  }

  /* ---------- Navegador: micrófono, golpes y voz ---------- */
  const browser = typeof window !== "undefined" && typeof document !== "undefined";
  const MODELS = { es: "/models/vosk-model-small-es.tar.gz", ca: "/models/vosk-model-small-ca.tar.gz" }, LIB_URL = "/vendor/vosk.js";
  let lib = null; const models = {};
  const loadLib = () => lib || (lib = new Promise((ok, ko) => { if (window.Vosk) return ok(window.Vosk); const s = document.createElement("script"); s.src = LIB_URL; s.onload = () => ok(window.Vosk); s.onerror = ko; document.head.appendChild(s); }));
  async function loadModel(lang) {
    if (models[lang]) return models[lang];
    const url = MODELS[lang], head = await fetch(url, { method: "HEAD" }).catch(() => null);
    if (!head || !head.ok) throw new Error("sin modelo");
    const V = await loadLib();
    // ~40 MB por idioma la primera vez (luego queda en la caché del navegador); si no termina en 2 min, se sigue sin él
    models[lang] = Promise.race([V.createModel(url), new Promise((_, ko) => setTimeout(() => ko(new Error("tiempo")), api.loadMs))]);
    return models[lang].catch(e => { delete models[lang]; throw e; });
  }
  /* Escucha. onHit({t}) con t en ms del reloj de la app; onCall(cue con t) por cada frase entendida.
     src: MediaStream (micrófono) o AudioBuffer (vídeo de prueba, se procesa de una vez). */
  async function listen(src, { now, onHit, onCall, onStatus, names, langs = ["es", "ca"] }) {
    const AC = window.AudioContext || window.webkitAudioContext;
    let ctx = null, node = null, recs = [], stopped = false, sr, t0;
    const say = s => onStatus && onStatus(s);
    const hits = (det, data, base) => det.push(data).forEach(h => onHit && onHit({ t: base + h.t * 1000, db: h.db }));
    const label = { es: "castellano", ca: "català" }, nameList = Object.values(names || {}).flat();
    const voice = async lang => {
      try {
        const m = await loadModel(lang); if (stopped) return null;
        const r = new m.KaldiRecognizer(sr, JSON.stringify(grammar(lang, nameList))); r.setWords(true);
        const tr = src && src.getChannelData ? 0 : now();     // los tiempos de Vosk cuentan desde que empieza a escuchar
        r.on("result", msg => {
          const res = msg.result || {}; if (!res.text) return;
          const ws = res.result || [], c = parse(res.text, names);
          c.t = tr + (ws.length ? ws[0].start : 0) * 1000; c.sure = !ws.length || ws.every(x => x.conf >= 0.75); c.lang = lang;
          onCall && onCall(c);
        });
        return r;
      } catch (e) { return null; }
    };
    const voices = async () => {                            // los idiomas de uno en uno: menos memoria al arrancar
      say("voz: cargando"); const ok = [];
      for (const l of langs) { const r = await voice(l); if (stopped) return; if (r) { recs.push(r); ok.push(label[l]); } }
      say(ok.length ? `voz: ${ok.join(" + ")}` : "voz: falta el modelo");
    };
    if (src && src.getChannelData) {                       // vídeo de prueba: todo el audio de golpe
      sr = src.sampleRate; t0 = 0; const d = src.getChannelData(0), det = new HitDetector(sr);
      hits(det, d, 0); await voices();
      for (const r of recs) { for (let k = 0; k < d.length; k += sr) r.acceptWaveformFloat(d.subarray(k, k + sr), sr); r.retrieveFinalResult(); }
      return { stop() { stopped = true; recs.forEach(r => r.remove()); } };
    }
    ctx = new AC(); sr = ctx.sampleRate; t0 = now() - ctx.currentTime * 1000;
    const det = new HitDetector(sr), inp = ctx.createMediaStreamSource(src);
    node = ctx.createScriptProcessor(4096, 1, 1);
    node.onaudioprocess = ev => {
      const d = ev.inputBuffer.getChannelData(0);
      hits(det, d, t0);
      for (const r of recs) r.acceptWaveformFloat(d, sr);
    };
    inp.connect(node); node.connect(ctx.destination);
    voices();
    return { stop() { stopped = true; try { node.disconnect(); inp.disconnect(); ctx.close(); } catch (_) {} recs.forEach(r => r.remove()); } };
  }

  const api = { HitDetector, parse, fits, whoByCall, sameAsNow, combine, isScore, grammar, GRAMMAR, listen: browser ? listen : null, MODELS, loadMs: 120000 };
  return api;
});
