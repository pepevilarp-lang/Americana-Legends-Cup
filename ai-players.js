/* =====================================================================
   TLC · Jugadores en la pista (en el propio móvil, sin red neuronal)
   - Fondo aprendido poco a poco (320×180): lo que se mueve y no es pista son los jugadores.
   - Pies del jugador (parte baja de la mancha) → metros de pista con la homografía de la calibración.
   - Filtros: pies dentro de la pista (con margen para el fondo y los pasillos), tamaño de persona
     según la distancia, como mucho uno por mitad (individuales).
   - Posición suavizada, saltos imposibles descartados y un mínimo de movimiento para que el ruido
     de la imagen no cuente como metros corridos.
   - Cambio de lado: se compara el color de la camiseta de cada mitad con el de antes.
   Todo es INFORMACIÓN (metros, velocidad, mapa de calor, aviso de cambio de lado): no toca el marcador.
   ===================================================================== */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./ai-vision.js"));
  else root.TLCPlayers = factory(root.TLCVision);
})(typeof self !== "undefined" ? self : this, function (V) {
  "use strict";
  const { W_D, LEN, NET, apply } = V;
  const GW = 320, GH = 180;                                   // rejilla de trabajo
  const MAX_V = 9, MIN_MOVE = 0.35, ALPHA = 0.35;             // m/s máx. (sprint), m mínimos para sumar, suavizado

  class PlayerTracker {
    constructor(calib, opt = {}) {
      this.calib = calib; this.bg = null; this.n = 0; this.opt = opt;
      this.side = { near: track(), far: track() };
      this.heat = { near: new Float32Array(16 * 32), far: new Float32Array(16 * 32) };   // celdas de 1 m: x −2.5…13.5, y −4…28
      this.ref = null; this.swapVotes = 0; this.swaps = [];
    }
    /* img: {data,width,height} RGBA (cualquier tamaño, se muestrea a 320×180); t: milisegundos;
       who: { near: "a", far: "b" } (según el marcador) para sumar a cada JUGADOR aunque cambien de lado */
    push(img, t, who) {
      this.who = who || null;
      const g = sample(img), n = GW * GH;
      if (!this.bg) { this.bg = Float32Array.from(g.lum); this.bgC = Float32Array.from(g.rgb); this.n = 1; return null; }
      this.n++;
      const fg = new Uint8Array(n), lr = this.n < 30 ? 0.2 : 0.02;
      for (let i = 0; i < n; i++) {
        const d = Math.abs(g.lum[i] - this.bg[i]) + 0.5 * (Math.abs(g.rgb[i * 3] - this.bgC[i * 3]) + Math.abs(g.rgb[i * 3 + 2] - this.bgC[i * 3 + 2])) / 2;
        // sombra (o el suelo que una sombra deja al irse): más oscuro o más claro que el fondo pero con el MISMO color
        // (tierra a la sombra / al sol) → no es jugador
        const r = g.lum[i] / Math.max(1, this.bg[i]);
        const cd = Math.max(Math.abs(g.rgb[i * 3] / Math.max(1, g.lum[i]) - this.bgC[i * 3] / Math.max(1, this.bg[i])),
          Math.abs(g.rgb[i * 3 + 2] / Math.max(1, g.lum[i]) - this.bgC[i * 3 + 2] / Math.max(1, this.bg[i])));   // diferencia de color (sin la luz)
        const shadow = (r > 0.3 && r < 0.92 && cd < 0.18) || (r > 1.08 && r < 1.7 && cd < 0.12);
        fg[i] = d > 28 && !shadow ? 1 : 0;
        const a = fg[i] || (shadow && d > 28) ? lr * 0.15 : lr; // lo que se mueve (y las sombras) entra muy despacio en el fondo
        this.bg[i] += (g.lum[i] - this.bg[i]) * a; for (let c = 0; c < 3; c++) this.bgC[i * 3 + c] += (g.rgb[i * 3 + c] - this.bgC[i * 3 + c]) * a;
      }
      // corte o cámara movida: casi toda la imagen «cambia» → se aprende el fondo de nuevo y no se suman metros a través del salto
      let fgN = 0; for (let i = 0; i < n; i++) fgN += fg[i];
      if (fgN > n * 0.25) { this.bg = Float32Array.from(g.lum); this.bgC = Float32Array.from(g.rgb); this.n = 1; this.cuts = (this.cuts || 0) + 1;
        for (const s of ["near", "far"]) Object.assign(this.side[s], { pos: null, raw: null, anchor: null, hist: [] }); return null; }
      if (this.n < 10) return null;                            // el fondo aún no está aprendido
      const blobs = components(close(fg)), sx = img.width / GW, sy = img.height / GH, out = { near: null, far: null };
      for (const b of blobs) {
        if (b.a < 12) continue;
        const fx = (b.x0 + b.x1 + 1) / 2 * sx, fy = (b.y1 + 1) * sy;               // pies, en la imagen original
        const [X, Y] = apply(this.calib.H, fx, fy);
        if (!(X > -2 && X < W_D + 2 && Y > -6 && Y < LEN + 6) || Math.abs(Y - NET) < 1.2) continue;   // fuera de la pista o junto a la red (postes, recogepelotas)
        const ppm = Math.hypot(...sub(apply(this.calib.Hi, X + 0.5, Y), apply(this.calib.Hi, X - 0.5, Y)));   // píxeles por metro ahí
        const hPx = (b.y1 - b.y0 + 1) * sy, wPx = (b.x1 - b.x0 + 1) * sx, exp = 1.75 * ppm;
        if (hPx < 0.35 * exp || hPx > 1.8 * exp || wPx > 2.2 * ppm + 6) continue;  // no tiene tamaño de persona ahí
        const side = Y < NET ? "near" : "far", cand = { X, Y, a: b.a, box: [b.x0 * sx, b.y0 * sy, (b.x1 + 1) * sx, (b.y1 + 1) * sy], col: torso(g.rgb, fg, b) };
        // continuidad: si ya se le seguía, gana la mancha más cercana a donde estaba; si no, la más grande
        const last = this.side[side].raw, key = c => last ? -Math.hypot(c.X - last[0], c.Y - last[1]) : c.a;
        if (!out[side] || key(cand) > key(out[side])) out[side] = cand;
      }
      for (const s of ["near", "far"]) { const p = out[s]; if (p) this.update(s, p, t); }
      this.colorCheck(out, t);
      return out;
    }
    update(s, p, t) {
      const T = this.side[s];
      if (T.pos) {
        const dt = Math.max(1e-3, (t - T.t) / 1000), d = Math.hypot(p.X - T.raw[0], p.Y - T.raw[1]);
        if (d / dt > MAX_V * 1.6 && dt < 1.5) { T.rej++; return; }                   // salto imposible (otra persona, sombra)
      }
      T.run = T.t && t - T.t < 600 ? (T.run || 0) + 1 : 1;     // fotogramas seguidos con el jugador
      T.raw = [p.X, p.Y];
      T.pos = T.pos ? [T.pos[0] + ALPHA * (p.X - T.pos[0]), T.pos[1] + ALPHA * (p.Y - T.pos[1])] : [p.X, p.Y];
      if (!T.anchor) T.anchor = { pos: T.pos.slice(), t };
      const dA = Math.hypot(T.pos[0] - T.anchor.pos[0], T.pos[1] - T.anchor.pos[1]), dtA = (t - T.anchor.t) / 1000;
      if (T.run < 3) { T.anchor = { pos: T.pos.slice(), t }; T.hist = []; }   // aún no es fiable: no suma
      else if (dA >= MIN_MOVE) {                               // se suman tramos de ≥35 cm: el temblor no cuenta
        const v = dA / Math.max(dtA, 1e-3);
        if (v <= MAX_V) { T.dist += dA; T.path.push([+T.pos[0].toFixed(2), +T.pos[1].toFixed(2)]); const P = this.player(s); if (P) P.dist += dA; }
        T.anchor = { pos: T.pos.slice(), t };
      }
      // velocidad punta: lo recorrido en el último segundo (estable aunque la mancha tiemble)
      if (T.run >= 3) T.hist.push([t, T.pos[0], T.pos[1]]); while (T.hist.length && t - T.hist[0][0] > 1200) T.hist.shift();
      const h0 = T.hist[0], span = h0 ? (t - h0[0]) / 1000 : 0;
      if (h0 && span >= 0.8) { const v = Math.hypot(T.pos[0] - h0[1], T.pos[1] - h0[2]) / span; if (v <= MAX_V) { T.vmax = Math.max(T.vmax, v); const P = this.player(s); if (P) P.vmax = Math.max(P.vmax, v); } }
      T.t = t; T.seen++;
      const cx = Math.floor(T.pos[0] + 2.5), cy = Math.floor(T.pos[1] + 4);
      if (cx >= 0 && cx < 16 && cy >= 0 && cy < 32) this.heat[s][cy * 16 + cx]++;
      // mapa de calor de cada jugador visto desde SU fondo (los dos comparables): celdas de 1 m, x −2,5…13,5, y −4…12
      const P = this.player(s);
      if (P && T.run >= 3) { const X = s === "near" ? T.pos[0] : W_D - T.pos[0], Y = s === "near" ? T.pos[1] : LEN - T.pos[1];
        const hx = Math.floor(X + 2.5), hy = Math.floor(Y + 4); if (hx >= 0 && hx < 16 && hy >= 0 && hy < 16) P.heat[hy * 16 + hx]++; }
      if (T.path.length > 4000) T.path.splice(0, 1000);
    }
    /* Cambio de lado: los colores de las dos mitades aparecen cruzados respecto a los de referencia durante ~3 s */
    colorCheck(out, t) {
      if (!out.near || !out.far || !out.near.col || !out.far.col) return;
      const n = out.near.col, f = out.far.col;
      if (!this.ref) { this.refN = (this.refN || 0) + 1; this.acc = this.acc || { n: [0, 0, 0], f: [0, 0, 0] };
        for (let c = 0; c < 3; c++) { this.acc.n[c] += n[c]; this.acc.f[c] += f[c]; }
        if (this.refN >= 30) this.ref = { n: this.acc.n.map(v => v / 30), f: this.acc.f.map(v => v / 30) }; return; }
      const dd = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      if (dd(this.ref.n, this.ref.f) < 40) return;             // camisetas parecidas: no se puede saber
      const same = dd(n, this.ref.n) + dd(f, this.ref.f), crossed = dd(n, this.ref.f) + dd(f, this.ref.n);
      this.swapVotes = crossed < same * 0.6 ? this.swapVotes + 1 : Math.max(0, this.swapVotes - 2);
      if (this.swapVotes >= 20) { this.swaps.push(t); this.ref = { n: this.ref.f, f: this.ref.n }; this.swapVotes = 0; }
    }
    player(s) { const id = this.who && this.who[s]; if (!id) return null; this.per = this.per || {};
      return (this.per[id] = this.per[id] || { dist: 0, vmax: 0, heat: new Array(256).fill(0) }); }
    /* Lo que se guarda en el partido: por jugador, metros, velocidad punta (m/s) y mapa de calor 16×16 */
    perPlayer() { const o = {}; for (const [id, P] of Object.entries(this.per || {})) o[id] = { dist: +P.dist.toFixed(1), vmax: +P.vmax.toFixed(2), heat: P.heat.slice() }; return o; }
    stats() {
      const r = s => { const T = this.side[s]; return { dist: +T.dist.toFixed(1), vmax: +T.vmax.toFixed(1), seen: T.seen, rejected: T.rej, pos: T.pos && T.pos.map(v => +v.toFixed(2)) }; };
      return { near: r("near"), far: r("far"), swaps: this.swaps.slice(), cuts: this.cuts || 0 };
    }
  }
  function track() { return { pos: null, raw: null, t: 0, anchor: null, dist: 0, vmax: 0, seen: 0, rej: 0, path: [], hist: [] }; }
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  function sample(img) {
    const { data, width: w, height: h } = img, n = GW * GH, lum = new Float32Array(n), rgb = new Float32Array(n * 3);
    for (let y = 0; y < GH; y++) { const sy = Math.min(h - 1, Math.floor((y + 0.5) * h / GH));
      for (let x = 0; x < GW; x++) { const sx = Math.min(w - 1, Math.floor((x + 0.5) * w / GW)), p = (sy * w + sx) * 4, i = y * GW + x;
        rgb[i * 3] = data[p]; rgb[i * 3 + 1] = data[p + 1]; rgb[i * 3 + 2] = data[p + 2]; lum[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]; } }
    return { lum, rgb };
  }
  function close(m) {                                          // dilatar y erosionar (3×3): une piernas, brazos y tronco
    const d = new Uint8Array(m.length), e = new Uint8Array(m.length);
    for (let y = 1; y < GH - 1; y++) for (let x = 1; x < GW - 1; x++) { const i = y * GW + x;
      d[i] = m[i] | m[i - 1] | m[i + 1] | m[i - GW] | m[i + GW] | m[i - GW - 1] | m[i - GW + 1] | m[i + GW - 1] | m[i + GW + 1]; }
    for (let y = 1; y < GH - 1; y++) for (let x = 1; x < GW - 1; x++) { const i = y * GW + x;
      e[i] = d[i] & d[i - 1] & d[i + 1] & d[i - GW] & d[i + GW]; }
    return e;
  }
  function components(m) {
    const lab = new Int32Array(m.length), out = [], st = [];
    for (let s = 0; s < m.length; s++) {
      if (!m[s] || lab[s]) continue;
      const id = out.length + 1, b = { a: 0, x0: GW, y0: GH, x1: 0, y1: 0, px: [] }; lab[s] = id; st.push(s);
      while (st.length) { const i = st.pop(), x = i % GW, y = (i / GW) | 0; b.a++; b.px.push(i);
        if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
        for (const j of [i - 1, i + 1, i - GW, i + GW]) if (j >= 0 && j < m.length && m[j] && !lab[j] && Math.abs((j % GW) - x) <= 1) { lab[j] = id; st.push(j); } }
      out.push(b);
    }
    return out;
  }
  function torso(rgb, fg, b) {                                 // color medio de la parte de arriba de la mancha (camiseta)
    const top = b.y0 + (b.y1 - b.y0) * 0.45; let n = 0; const c = [0, 0, 0];
    for (const i of b.px) { if (((i / GW) | 0) > top) continue; c[0] += rgb[i * 3]; c[1] += rgb[i * 3 + 1]; c[2] += rgb[i * 3 + 2]; n++; }
    return n >= 6 ? c.map(v => v / n) : null;
  }
  /* Suma lo guardado antes (otra sesión del mismo partido) con lo de ahora */
  function merge(a, b) {
    const o = {}; for (const id of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) {
      const x = (a || {})[id] || { dist: 0, vmax: 0, heat: [] }, y = (b || {})[id] || { dist: 0, vmax: 0, heat: [] };
      o[id] = { dist: +((x.dist || 0) + (y.dist || 0)).toFixed(1), vmax: Math.max(x.vmax || 0, y.vmax || 0), heat: Array.from({ length: 256 }, (_, k) => (x.heat[k] || 0) + (y.heat[k] || 0)) };
    } return o;
  }
  return { PlayerTracker, merge, HEAT: { cols: 16, rows: 16, x0: -2.5, y0: -4 } };
});
