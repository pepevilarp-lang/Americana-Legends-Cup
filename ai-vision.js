/* =====================================================================
   TLC · Visión de pista en el propio móvil (sin enviar vídeo a ningún servidor)
   - Calibración: 4 toques sobre la imagen → homografía imagen ↔ pista (metros)
   - Bola: color (amarillo fluorescente sobre tierra) + movimiento entre fotogramas
   - Seguimiento: tramos coherentes de trayectoria
   - Eventos: botes y golpes (cambios bruscos de trayectoria), proyectados a la pista
   - Juez del punto: propone quién gana el punto, con su motivo y su CONFIANZA.
     Nunca decide sola si no está segura: el marcador lo cambia el motor de reglas
     solo con confianza alta, o cuando un jugador confirma.
   Funciona en el navegador (window.TLCVision) y en Node (pruebas con vídeos reales).
   LIMITACIÓN: la cámara debe estar QUIETA (trípode o valla). Con la cámara en la mano
   el movimiento del fondo engaña al detector.
   ===================================================================== */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.TLCVision = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const W_D = 10.97, W_S = 8.23, LEN = 23.77, NET = LEN / 2, SB = 11.885 - 6.40, AL = (W_D - W_S) / 2;

  /* ---------- Geometría ---------- */
  function solve(A, b) {                       // Gauss con pivoteo
    const n = b.length, M = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-12) return null;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    return M.map((r, i) => r[n] / r[i]);
  }
  /* Homografía de mínimos cuadrados con ≥4 pares de puntos */
  function homography(src, dst) {
    const A = [], b = [];
    src.forEach(([x, y], i) => { const [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v); });
    // ecuaciones normales (AᵀA h = Aᵀb)
    const At = A[0].map((_, c) => A.map(r => r[c]));
    const AtA = At.map(r => At.map(c => r.reduce((s, x, k) => s + x * c[k], 0)));
    const Atb = At.map(r => r.reduce((s, x, k) => s + x * b[k], 0));
    const h = solve(AtA, Atb); if (!h) return null;
    return [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], 1]];
  }
  function invert(H) {
    const [[a, b, c], [d, e, f], [g, h, i]] = H, det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    if (Math.abs(det) < 1e-12) return null;
    const m = [[e * i - f * h, c * h - b * i, b * f - c * e], [f * g - d * i, a * i - c * g, c * d - a * f], [d * h - e * g, b * g - a * h, a * e - b * d]];
    return m.map(r => r.map(x => x / det));
  }
  function apply(H, x, y) { const w = H[2][0] * x + H[2][1] * y + H[2][2]; return [(H[0][0] * x + H[0][1] * y + H[0][2]) / w, (H[1][0] * x + H[1][1] * y + H[1][2]) / w]; }

  /* Puntos que el jugador toca en la calibración (en este orden) y dónde están en la pista real (metros).
     Si alguno no entra en el encuadre se salta («No se ve»): bastan 4, sin que todos estén en la misma línea. */
  const CALIB = [
    { k: "bl", txt: "Esquina izquierda del fondo de tu lado (línea de individuales)", m: [AL, 0] },
    { k: "br", txt: "Esquina derecha del fondo de tu lado (línea de individuales)", m: [AL + W_S, 0] },
    { k: "sl", txt: "Extremo izquierdo de la línea de saque de tu lado", m: [AL, SB] },
    { k: "sr", txt: "Extremo derecho de la línea de saque de tu lado", m: [AL + W_S, SB] },
    { k: "fl", txt: "Esquina izquierda del fondo del otro lado (individuales)", m: [AL, LEN] },
    { k: "fr", txt: "Esquina derecha del fondo del otro lado (individuales)", m: [AL + W_S, LEN] },
  ];
  /* taps: array con un punto [x,y] o null por cada entrada de CALIB */
  function calibrate(taps) {
    if (!taps) return null;
    const src = [], dst = [], rows = new Set();
    taps.forEach((p, k) => { if (p && CALIB[k]) { src.push(p); dst.push(CALIB[k].m); rows.add(CALIB[k].m[1]); } });
    if (src.length < 4 || rows.size < 2) return null;
    // con 4 puntos, no pueden estar 3 en la misma línea
    if (src.length === 4 && [...rows].some(r => dst.filter(d => d[1] === r).length >= 3)) return null;
    const H = homography(src, dst); if (!H) return null;
    const Hi = invert(H); if (!Hi) return null;
    // comprobaciones: la red queda entre el fondo cercano y el lejano, y los puntos tocados encajan (error < 0,35 m)
    const net = apply(Hi, W_D / 2, NET), svc = apply(Hi, W_D / 2, SB), base = apply(Hi, W_D / 2, 0), far = apply(Hi, W_D / 2, LEN);
    if (!(far[1] < net[1] && net[1] < svc[1] && svc[1] < base[1])) return null;
    const err = Math.max(...src.map((p, k) => { const q = apply(H, p[0], p[1]); return Math.hypot(q[0] - dst[k][0], q[1] - dst[k][1]); }));
    if (err > 0.35) return null;
    return { H, Hi, farY: far[1], err };
  }
  /* Líneas de la pista para dibujarlas encima del vídeo */
  function courtLines() {
    return [[[0, 0], [W_D, 0]], [[0, LEN], [W_D, LEN]], [[0, 0], [0, LEN]], [[W_D, 0], [W_D, LEN]], [[AL, 0], [AL, LEN]], [[AL + W_S, 0], [AL + W_S, LEN]],
      [[AL, SB], [AL + W_S, SB]], [[AL, LEN - SB], [AL + W_S, LEN - SB]], [[W_D / 2, SB], [W_D / 2, LEN - SB]], [[-0.9, NET], [W_D + 0.9, NET]]];
  }

  /* ---------- Bola: color + movimiento ---------- */
  // amarillo fluorescente: tono 26–84° (en 0–360), saturado y luminoso; la tierra batida está en 10–20°
  function isBall(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b); if (mx < 165) return false;
    const d = mx - mn; if (d < mx * 0.31) return false;
    let h; if (mx === r) h = 60 * (((g - b) / d) % 6); else if (mx === g) h = 60 * ((b - r) / d + 2); else h = 60 * ((r - g) / d + 4);
    if (h < 0) h += 360;
    return h >= 26 && h <= 84;
  }
  /* Desplazamiento global entre dos fotogramas (si el móvil se mueve un poco en la valla).
     Se busca en una versión reducida 1/4 y se devuelve en píxeles reales. */
  function small(g, w, h) { const W = w >> 2, H = h >> 2, s = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) s[y * W + x] = g[(y << 2) * w + (x << 2)];
    return { s, W, H }; }
  function shift(a, b, R = 6) {                  // cuánto hay que mover b para que encaje con a
    let best = [0, 0], bs = Infinity; const { W, H } = a, m = R + 2;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      let sad = 0;
      for (let y = m; y < H - m; y += 2) { const ra = y * W, rb = (y - dy) * W - dx; for (let x = m; x < W - m; x += 2) sad += Math.abs(a.s[ra + x] - b.s[rb + x]); }
      if (sad < bs) { bs = sad; best = [dx, dy]; }
    }
    return [best[0] * 4, best[1] * 4];
  }
  class BallDetector {
    constructor(opt = {}) { this.diff = opt.diff || 14; this.g1 = null; this.g2 = null; this.calib = opt.calib || null; this.s1 = null; this.s2 = null; this.d1 = [0, 0]; this.d2 = [0, 0]; }
    /* img: {data: RGBA, width, height}. Devuelve candidatos [{x,y,a}] en píxeles. */
    process(img) {
      const { data, width: w, height: h } = img, n = w * h, g = new Uint8Array(n);
      for (let i = 0, p = 0; i < n; i++, p += 4) g[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
      const out = [], sm = small(g, w, h);
      if (this.g1 && this.g2 && this.g1.length === n) {
        // compensa el movimiento de la cámara respecto a los dos fotogramas anteriores
        const d1 = shift(sm, this.s1), d2 = shift(sm, this.s2);
        const m = new Uint8Array(n), T = this.diff, g1 = this.g1, g2 = this.g2;
        for (let y = 0; y < h; y++) {
          const y1 = y - d1[1], y2 = y - d2[1]; if (y1 < 0 || y1 >= h || y2 < 0 || y2 >= h) continue;
          for (let x = 0; x < w; x++) {
            const x1 = x - d1[0], x2 = x - d2[0]; if (x1 < 0 || x1 >= w || x2 < 0 || x2 >= w) continue;
            const i = y * w + x, p = i << 2;
            if (Math.abs(g[i] - g1[y1 * w + x1]) > T && Math.abs(g[i] - g2[y2 * w + x2]) > T && isBall(data[p], data[p + 1], data[p + 2])) m[i] = 1;
          }
        }
        // componentes conectados (pocos píxeles: búsqueda por pila)
        const stack = new Int32Array(n);
        for (let i = 0; i < n; i++) {
          if (m[i] !== 1) continue;
          let top = 0, cnt = 0, sx = 0, sy = 0, x0 = w, x1 = 0, y0 = h, y1 = 0; stack[top++] = i; m[i] = 2;
          while (top) {
            const j = stack[--top], x = j % w, y = (j / w) | 0; cnt++; sx += x; sy += y;
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
            const nb = [j - 1, j + 1, j - w, j + w, j - w - 1, j - w + 1, j + w - 1, j + w + 1];
            for (const k of nb) if (k >= 0 && k < n && m[k] === 1) { m[k] = 2; stack[top++] = k; }
          }
          const bw = x1 - x0 + 1, bh = y1 - y0 + 1, s = Math.max(w, h) / 1024;
          if (cnt >= 2 && cnt <= 160 * s * s && Math.max(bw, bh) <= 22 * s && Math.max(bw, bh) / Math.min(bw, bh) < 4.5) {
            const x = sx / cnt, y = sy / cnt;
            if (this.inRoi(x, y) && !this.onLine(x, y)) out.push({ x, y, a: cnt });
          }
        }
      }
      this.g2 = this.g1; this.g1 = g; this.s2 = this.s1; this.s1 = sm;
      return out;
    }
    /* Las líneas blancas parpadean si la cámara se mueve un poco: lo que cae justo encima de una línea no cuenta como bola */
    onLine(x, y) {
      if (!this.calib) return false;
      const [cx, cy] = apply(this.calib.H, x, y), t = 0.09;
      const xs = [0, AL, W_D / 2, AL + W_S, W_D], ys = [0, SB, LEN - SB, LEN];
      if (cy >= -0.3 && cy <= LEN + 0.3 && xs.some(v => Math.abs(cx - v) < t * (1 + cy / 8))) return true;
      if (cx >= -0.3 && cx <= W_D + 0.3 && ys.some(v => Math.abs(cy - v) < t * (1 + cy / 8))) return true;
      return false;
    }
    inRoi(x, y) {
      if (!this.calib) return true;
      const [cx, cy] = apply(this.calib.H, x, y);
      return cx > -4 && cx < W_D + 4 && cy > -6 && cy < LEN + 8 && y > this.calib.farY - 160 * (this.scale || 1);
    }
  }

  /* ---------- Seguimiento: tramos coherentes ---------- */
  class Tracker {
    constructor() { this.active = []; this.done = []; this.minLen = 6; }
    push(i, cands) {
      const used = new Set(), next = [];
      for (const t of this.active) {
        const [li, lx, ly] = t.pts[t.pts.length - 1], dt = i - li, v = t.v;
        const px = lx + (v ? v[0] * dt : 0), py = ly + (v ? v[1] * dt : 0);
        let best = null;
        cands.forEach((c, k) => { if (used.has(k)) return; const d = Math.hypot(c.x - px, c.y - py), lim = (v ? 26 : 60) + 10 * dt;
          if (d < lim && (!best || d < best[0])) best = [d, k]; });
        if (best) {
          const c = cands[best[1]], nv = [(c.x - lx) / dt, (c.y - ly) / dt];
          // una bola no va en zigzag: si el cambio de velocidad es enorme, no es la misma bola
          if (v && Math.hypot(nv[0] - v[0], nv[1] - v[1]) > Math.max(14, 1.6 * Math.hypot(v[0], v[1]))) { if (i - li <= 4) next.push(t); else if (t.pts.length >= this.minLen) this.done.push(t); continue; }
          used.add(best[1]); t.v = nv; t.pts.push([i, c.x, c.y]); next.push(t);
        }
        else if (i - li <= 4) next.push(t);
        else if (t.pts.length >= this.minLen) this.done.push(t);
      }
      cands.forEach((c, k) => { if (!used.has(k)) next.push({ pts: [[i, c.x, c.y]] }); });
      this.active = next;
      // posición actual: el tramo confirmado más largo que siga vivo
      const live = this.active.filter(t => t.pts.length >= this.minLen && t.pts[t.pts.length - 1][0] === i).sort((a, b) => b.pts.length - a.pts.length)[0];
      return live ? live.pts[live.pts.length - 1] : null;
    }
  }

  /* ---------- Eventos: botes y golpes (con 2 fotogramas de retraso) ---------- */
  class EventDetector {
    constructor(calib) { this.calib = calib; this.buf = []; this.events = []; }
    push(p) {                                       // p: [i,x,y] o null
      if (!p) return null;
      const b = this.buf; b.push(p); if (b.length > 5) b.shift();
      if (b.length < 5) return null;
      const [A, B, C, D, E] = b; if (E[0] - A[0] > 8) return null;
      const dt1 = C[0] - A[0], dt2 = E[0] - C[0];
      const v1 = [(C[1] - A[1]) / dt1, (C[2] - A[2]) / dt1], v2 = [(E[1] - C[1]) / dt2, (E[2] - C[2]) / dt2];
      const turn = Math.hypot(v2[0] - v1[0], v2[1] - v1[1]), sp = Math.max(1, Math.hypot(v1[0], v1[1])), r = turn / sp;
      if (r < 0.6 || turn < 3) return null;
      const g = this.calib ? apply(this.calib.H, C[1], C[2]) : [0, 0];
      const ga = this.calib ? apply(this.calib.H, A[1], A[2]) : g, ge = this.calib ? apply(this.calib.H, E[1], E[2]) : g;
      const kind = Math.sign(g[1] - ga[1]) !== Math.sign(ge[1] - g[1]) && Math.abs(g[1] - ga[1]) + Math.abs(ge[1] - g[1]) > 0.6 ? "golpe" : "bote";
      const ev = { i: C[0], kind, x: C[1], y: C[2], g, r };
      const last = this.events[this.events.length - 1];
      if (last && ev.i - last.i < 6) { if (ev.r > last.r) this.events[this.events.length - 1] = ev; return null; }
      this.events.push(ev); return ev;
    }
  }

  /* ---------- Geometría de reglas ---------- */
  const inSingles = (x, y, m = 0) => x >= AL - m && x <= AL + W_S + m && y >= -m && y <= LEN + m;
  // distancia (m) a la línea más cercana del rectángulo; positiva dentro, negativa fuera
  function margin(x, y, x0, x1, y0, y1) { const d = Math.min(x - x0, x1 - x, y - y0, y1 - y); return d; }
  /* Cuadro de saque correcto. side: "near"|"far" (dónde está el que saca); deuce: true si el total de puntos del juego es par */
  function serviceBox(side, deuce) {
    const c = W_D / 2;
    if (side === "near") return deuce ? [AL, c, NET, LEN - SB] : [c, AL + W_S, NET, LEN - SB];   // saca de la derecha → cruzado a la izquierda
    return deuce ? [c, AL + W_S, SB, NET] : [AL, c, SB, NET];
  }

  /* ---------- Juez del punto ----------
     Recibe los eventos del punto y el contexto del marcador; devuelve una propuesta
     { w: "near"|"far"|null, kind: "punto"|"falta", why, conf: "alta"|"media"|"baja" } */
  function judge(events, ctx) {
    const { serverSide, deuce, coverage } = ctx;   // coverage: fracción de fotogramas del punto con bola seguida (0–1)
    const sideOf = e => (e.g[1] < NET ? "near" : "far");
    // el punto empieza en el golpe de saque: lo de antes (botar la bola, el lanzamiento) no cuenta
    let ev = events.filter(e => e.kind === "bote" || e.kind === "golpe");
    const srvHit = ev.findIndex(e => e.kind === "golpe" && sideOf(e) === serverSide);
    if (srvHit >= 0) ev = ev.slice(srvHit);
    const other = s => (s === "near" ? "far" : "near");
    const q = c => (coverage >= 0.65 ? c : c === "alta" ? "media" : "baja");
    const bounces = ev.filter(e => e.kind === "bote");
    if (!bounces.length) return { w: null, why: "No he visto ningún bote", conf: "baja" };
    // 1) el saque: primer bote tras el golpe de saque
    const first = bounces[0];
    if (sideOf(first) === serverSide) return { w: null, why: "El primer bote cae en el lado del que saca (no lo entiendo)", conf: "baja" };
    const box = serviceBox(serverSide, deuce), mb = margin(first.g[0], first.g[1], ...box);
    if (mb < -0.15) return { w: null, kind: "falta", why: `Saque fuera del cuadro (${Math.round(-mb * 100)} cm)`, conf: q(mb < -0.4 ? "alta" : "media") };
    if (mb < 0.05) return { w: null, kind: "falta?", why: "Saque sobre la línea: revisa", conf: "baja" };
    // 2) el resto del punto
    for (let k = 1; k < bounces.length; k++) {
      const b = bounces[k], prev = bounces[k - 1], s = sideOf(b);
      const hitBetween = ev.some(e => e.kind === "golpe" && e.i > prev.i && e.i < b.i);
      if (!hitBetween && sideOf(prev) === s) return { w: other(s), kind: "punto", why: "Doble bote", conf: q("media") };
      const m = margin(b.g[0], b.g[1], AL, AL + W_S, s === "near" ? 0 : NET, s === "near" ? NET : LEN);
      if (m < -0.15) return { w: s, kind: "punto", why: `Bola fuera (${Math.round(-m * 100)} cm)`, conf: q(m < -0.5 ? "alta" : "media") };
    }
    const lastB = bounces[bounces.length - 1], s = sideOf(lastB);
    const hitAfter = ev.some(e => e.kind === "golpe" && e.i > lastB.i);
    if (!hitAfter && bounces.length >= 2) return { w: other(s), kind: "punto", why: "Nadie devuelve el último bote", conf: "baja" };
    return { w: null, why: "No sé cómo acaba el punto", conf: "baja" };
  }

  return { W_D, W_S, LEN, NET, SB, AL, CALIB, homography, invert, apply, calibrate, courtLines, isBall, BallDetector, Tracker, EventDetector, serviceBox, judge, inSingles };
});
