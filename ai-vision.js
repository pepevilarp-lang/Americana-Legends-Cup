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
    // izquierda/derecha SIEMPRE como se ve en la pantalla; esquinas de la pista de individuales (la línea de dentro)
    { k: "bl", txt: "Fondo de abajo · esquina IZQUIERDA en la pantalla (línea de dentro)", m: [AL, 0] },
    { k: "br", txt: "Fondo de abajo · esquina DERECHA en la pantalla (línea de dentro)", m: [AL + W_S, 0] },
    { k: "sl", txt: "Línea de saque de abajo · punta IZQUIERDA en la pantalla", m: [AL, SB] },
    { k: "sr", txt: "Línea de saque de abajo · punta DERECHA en la pantalla", m: [AL + W_S, SB] },
    { k: "fl", txt: "Fondo de arriba (tras la red) · esquina IZQUIERDA en la pantalla", m: [AL, LEN] },
    { k: "fr", txt: "Fondo de arriba (tras la red) · esquina DERECHA en la pantalla", m: [AL + W_S, LEN] },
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
    // comprobaciones: la red queda entre el fondo cercano y el lejano, y los puntos tocados encajan.
    // El error se mide en píxeles (lo que falla es el dedo): hasta 12 px se acepta y el ajuste a las líneas lo corrige.
    const net = apply(Hi, W_D / 2, NET), svc = apply(Hi, W_D / 2, SB), base = apply(Hi, W_D / 2, 0), far = apply(Hi, W_D / 2, LEN);
    if (!(far[1] < net[1] && net[1] < svc[1] && svc[1] < base[1])) return null;
    const err = Math.max(...src.map((p, k) => { const q = apply(Hi, dst[k][0], dst[k][1]); return Math.hypot(q[0] - p[0], q[1] - p[1]); }));
    if (err > 12) return null;
    return { H, Hi, farY: far[1], err, taps: src.map((p, k) => [p, dst[k]]) };
  }
  /* Líneas de la pista para dibujarlas encima del vídeo */
  function courtLines() {
    return [[[0, 0], [W_D, 0]], [[0, LEN], [W_D, LEN]], [[0, 0], [0, LEN]], [[W_D, 0], [W_D, LEN]], [[AL, 0], [AL, LEN]], [[AL + W_S, 0], [AL + W_S, LEN]],
      [[AL, SB], [AL + W_S, SB]], [[AL, LEN - SB], [AL + W_S, LEN - SB]], [[W_D / 2, SB], [W_D / 2, LEN - SB]], [[-0.9, NET], [W_D + 0.9, NET]]];
  }

  /* ---------- Ajuste fino a las líneas ----------
     Los toques con el dedo fallan unos píxeles y, en el fondo de la pista, eso son decenas de centímetros.
     Se recorren las líneas según la calibración, se busca en perpendicular la cresta blanca de verdad y se
     recalcula la homografía obligando a que cada punto encontrado caiga SOBRE su línea (x = cte o y = cte en la
     pista): son ecuaciones lineales, bien condicionadas, con cientos de puntos. Los toques pesan poco y solo anclan.
     Si no se ve bastante línea, o el resultado se aleja demasiado de los toques, se queda la calibración del usuario. */
  function refineCalib(calib, img, opt = {}) {
    if (!calib || !img) return null;
    const { data, width: w, height: h } = img, S = w / 640;
    const px = (x, y) => {                                                    // [luminancia, saturación]
      if (x < 0 || y < 0 || x >= w || y >= h) return null;
      const p = ((y | 0) * w + (x | 0)) << 2, r = data[p], g = data[p + 1], b = data[p + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      return [(r * 77 + g * 150 + b * 29) >> 8, mx ? (mx - mn) / mx : 0];
    };
    // la línea es una cresta clara y poco saturada respecto a lo que hay a los lados
    const ridge = (x0, y0, nx, ny, R) => {
      const prof = [];
      for (let o = -R; o <= R; o += 0.5) { const v = px(x0 + nx * o, y0 + ny * o); if (!v) return null; prof.push([o, v[0], v[1]]); }
      const lum = prof.map(q => q[1]).sort((a, b) => a - b), base = lum[Math.floor(lum.length * 0.3)], peak = lum[lum.length - 1];
      if (peak - base < 22) return null;
      const cut = base + (peak - base) * 0.5; let sw = 0, so = 0, sat = 1, first = null, last = null;
      for (const [o, l, s2] of prof) if (l > cut) { sw += l - cut; so += (l - cut) * o; if (l === peak) sat = s2; if (first == null) first = o; last = o; }
      // menos saturada que el suelo de al lado (relativo: en tierra muy roja la línea fina sale rosada, S≈0,6)
      const satBase = prof.filter(q => q[1] <= base).map(q => q[2]).sort((a, b) => a - b), sb = satBase.length ? satBase[satBase.length >> 1] : 1;
      if ((sat > 0.45 && sat > sb - 0.06) || last - first > 4 * S + 2) return null;   // ancho de más: no es una línea (jugador, sombra, otra línea al lado)
      return so / sw;
    };
    // líneas pintadas de la pista: [vertical?, valor constante, desde, hasta]
    const LINES = [[0, 0, 0, W_D], [0, LEN, 0, W_D], [0, SB, AL, AL + W_S], [0, LEN - SB, AL, AL + W_S],
      [1, 0, 0, LEN], [1, W_D, 0, LEN], [1, AL, 0, LEN], [1, AL + W_S, 0, LEN], [1, W_D / 2, SB, LEN - SB]];
    const cx = w / 2, cy = h / 2, sc = w / 2;                                // coordenadas normalizadas: mejor condicionado
    let H = calib.H, Hi = calib.Hi, support = 0, used = 0;
    for (const R of [10 * S, 6 * S, 3.5 * S, 2.5 * S]) {
      const rows = [], rhs = [], wts = []; let tried = 0;
      for (const [vert, c, a0, a1] of LINES) {
        const n = Math.max(6, Math.round((a1 - a0) / 0.4));
        for (let k = 1; k < n; k++) {
          const t = a0 + (a1 - a0) * k / n, G = vert ? [c, t] : [t, c], G2 = vert ? [c, t + 0.3] : [t + 0.3, c];
          const p = apply(Hi, G[0], G[1]), q = apply(Hi, G2[0], G2[1]);
          if (!(p[0] > 3 && p[1] > 3 && p[0] < w - 4 && p[1] < h - 4)) continue;
          tried++;
          let tx = q[0] - p[0], ty = q[1] - p[1]; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
          const o = ridge(p[0], p[1], -ty, tx, R); if (o == null) continue;
          const u = (p[0] - ty * o - cx) / sc, v = (p[1] + tx * o - cy) / sc;
          // peso: 1 / (metros que mide 1 píxel ahí), para que todos los puntos cuenten en píxeles
          const g1 = apply(H, p[0], p[1]), g2 = apply(H, p[0] - ty, p[1] + tx), mpp = Math.max(1e-3, Math.hypot(g2[0] - g1[0], g2[1] - g1[1]));
          rows.push(vert ? [u, v, 1, 0, 0, 0, -c * u, -c * v] : [0, 0, 0, u, v, 1, -c * u, -c * v]); rhs.push(c); wts.push(1 / mpp);
        }
      }
      support = tried ? rows.length / tried : 0; used = rows.length;
      if (rows.length < 24 || support < 0.25) return null;
      for (const [pt, m] of calib.taps || []) {                               // los toques anclan, con poco peso
        const u = (pt[0] - cx) / sc, v = (pt[1] - cy) / sc, wt = 2 * Math.max(...wts) * 0.15;
        rows.push([u, v, 1, 0, 0, 0, -m[0] * u, -m[0] * v]); rhs.push(m[0]); wts.push(wt);
        rows.push([0, 0, 0, u, v, 1, -m[1] * u, -m[1] * v]); rhs.push(m[1]); wts.push(wt);
      }
      const fit = (keep) => {
        const AtA = Array.from({ length: 8 }, () => new Array(8).fill(0)), Atb = new Array(8).fill(0);
        rows.forEach((r, k) => { if (!keep[k]) return; const wk = wts[k] * wts[k]; for (let i = 0; i < 8; i++) { Atb[i] += wk * r[i] * rhs[k]; for (let j = 0; j < 8; j++) AtA[i][j] += wk * r[i] * r[j]; } });
        const x = solve(AtA, Atb); if (!x) return null;
        // deshace la normalización: H = Hn · T
        const Hn = [[x[0], x[1], x[2]], [x[3], x[4], x[5]], [x[6], x[7], 1]], T = [[1 / sc, 0, -cx / sc], [0, 1 / sc, -cy / sc], [0, 0, 1]];
        const M = Hn.map(r => [0, 1, 2].map(j => r[0] * T[0][j] + r[1] * T[1][j] + r[2] * T[2][j]));
        return M.map(r => r.map(v => v / M[2][2]));
      };
      let keep = rows.map(() => true), Hn = fit(keep); if (!Hn) return null;
      // segunda vuelta sin los puntos que peor encajan (en píxeles)
      const resid = rows.map((r, k) => {
        const u = r[0] || r[3], v = r[1] || r[4], X = u * sc + cx, Y = v * sc + cy, g = apply(Hn, X, Y);
        return Math.abs((r[0] || r[1] || r[2] ? g[0] : g[1]) - rhs[k]) * wts[k];
      });
      const lim = Math.max(1.5, [...resid].sort((a, b) => a - b)[Math.floor(resid.length * 0.8)]);
      keep = resid.map(e => e <= lim); Hn = fit(keep); if (!Hn) return null;
      const Hin = invert(Hn); if (!Hin) return null;
      H = Hn; Hi = Hin;
    }
    // comprobaciones: geometría coherente y los toques siguen encajando (los dedos fallan, pero no tanto)
    const net = apply(Hi, W_D / 2, NET), svc = apply(Hi, W_D / 2, SB), base = apply(Hi, W_D / 2, 0), far = apply(Hi, W_D / 2, LEN);
    if (!(far[1] < net[1] && net[1] < svc[1] && svc[1] < base[1])) return null;
    const tapPx = (calib.taps || []).map(([pt, m]) => { const q = apply(Hi, m[0], m[1]); return Math.hypot(q[0] - pt[0], q[1] - pt[1]); });
    if (tapPx.length && Math.max(...tapPx) > 14 * S) return null;
    const moved = Math.max(...[[AL, 0], [AL + W_S, 0], [AL, LEN], [AL + W_S, LEN]].map(([x, y]) => { const a = apply(calib.Hi, x, y), b = apply(Hi, x, y); return Math.hypot(a[0] - b[0], a[1] - b[1]); }));
    return { ...calib, H, Hi, farY: far[1], refined: true, support: +support.toFixed(2), points: used, moved: +moved.toFixed(1) };
  }


  /* ---------- Calibración automática (sin toques) ----------
     1) Píxeles de línea: más claros que lo que tienen a ±τ (en vertical o en horizontal), poco saturados y con
        SUELO de pista a los dos lados (color saturado: tierra, dura azul o verde). Así no cuentan la cinta de la red,
        las vallas, los toldos ni los carteles.
     2) Hough → rectas «horizontales» (fondos y saque) y «laterales» (bandas y central), sin duplicados.
     3) Hipótesis: 2 horizontales × 2 laterales de la imagen ↔ 2 líneas × 2 líneas de la pista → homografía.
        Solo valen las coherentes (lejos arriba, la red entre medias, más estrecha al fondo, tamaño razonable).
     4) Puntuación en PÍXELES de pantalla sobre las líneas que deberían verse; la mejor se ajusta con refineCalib.
     Si el ajuste no se sostiene (pocas líneas de verdad debajo), devuelve null y se calibra con toques.
     Medido con los vídeos de la liga: 9 de 10 fotogramas bien; el que falla (móvil en la mano) se descarta solo. */
  function linePixels(img) {
    const { data, width: w, height: h } = img, n = w * h, L = new Float32Array(n), Sa = new Float32Array(n);
    for (let i = 0; i < n; i++) { const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      L[i] = 0.299 * r + 0.587 * g + 0.114 * b; Sa[i] = mx ? (mx - mn) / mx : 0; }
    const tau = Math.max(2, Math.round(w / 640 * 3)), T = 14, f = tau + 2, hor = new Uint8Array(n), ver = new Uint8Array(n);
    const surf = j => Sa[j] > 0.22 && L[j] > 40;
    // Línea = más clara Y menos saturada que el suelo de al lado (relativo, no absoluto): en tierra muy roja y con
    // líneas finas o con polvo, la línea sale rosada (S≈0,6 con la tierra a 0,8) y un umbral fijo la perdía.
    const paler = (i, j, k) => Sa[i] < Math.min(Sa[j], Sa[k]) - 0.06 || Sa[i] < 0.42;
    for (let y = f; y < h - f; y++) for (let x = f; x < w - f; x++) {
      const i = y * w + x, l = L[i]; if (l < 90) continue;
      const u = i - tau * w, d = i + tau * w, le = i - tau, ri = i + tau;
      if (l - L[u] > T && l - L[d] > T && paler(i, u, d) && surf(i - f * w) && surf(i + f * w)) hor[i] = 1;
      if (l - L[le] > T && l - L[ri] > T && paler(i, le, ri) && surf(i - f) && surf(i + f)) ver[i] = 1;
    }
    return { hor, ver, w, h };
  }
  const lYat = (l, x) => (l.r - x * Math.cos(l.th)) / Math.sin(l.th), lXat = (l, y) => (l.r - y * Math.sin(l.th)) / Math.cos(l.th);
  function houghLines(mask, w, h, a0, a1, top) {                 // ángulos en grados de la normal; [a0, a1] puede dar la vuelta
    const D = Math.ceil(Math.hypot(w, h)), NT = 360, R = 2 * D + 1, acc = new Int32Array(NT * R), cs = [], sn = [];
    for (let t = 0; t < NT; t++) { const d = t / 2, ok = a0 <= a1 ? d >= a0 && d <= a1 : d >= a0 || d <= a1; cs.push(ok ? Math.cos(t * Math.PI / NT) : NaN); sn.push(Math.sin(t * Math.PI / NT)); }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x])
      for (let t = 0; t < NT; t++) if (cs[t] === cs[t]) acc[t * R + Math.round(x * cs[t] + y * sn[t]) + D]++;
    const out = [], used = new Uint8Array(acc.length), horiz = a0 <= a1;
    const same = (a, b) => [0.1, 0.5, 0.9].every(q => Math.abs(horiz ? lYat(a, w * q) - lYat(b, w * q) : lXat(a, h * q) - lXat(b, h * q)) < 9);
    for (let k = 0; k < top * 20 && out.length < top; k++) {
      let best = -1, bv = 0; for (let i = 0; i < acc.length; i++) if (!used[i] && acc[i] > bv) { bv = acc[i]; best = i; }
      if (best < 0 || bv < 18) break;
      const t = Math.floor(best / R), r = best % R - D;
      for (let dt = -3; dt <= 3; dt++) for (let dr = -3; dr <= 3; dr++) { const rr = r + dr + D; if (rr >= 0 && rr < R) used[((t + dt + NT) % NT) * R + rr] = 1; }
      const l = { th: t * Math.PI / NT, r, votes: bv }; if (!out.some(o => same(o, l))) out.push(l);
    }
    return out;
  }
  const AC_MODEL = [[0, 0, 0, W_D], [0, LEN, 0, W_D], [0, SB, AL, AL + W_S], [0, LEN - SB, AL, AL + W_S],
    [1, 0, 0, LEN], [1, W_D, 0, LEN], [1, AL, 0, LEN], [1, AL + W_S, 0, LEN], [1, W_D / 2, SB, LEN - SB]];
  const acSamples = step => { const s = []; for (const [v, c, a0, a1] of AC_MODEL) for (let t = a0; t <= a1 + 1e-9; t += step) s.push(v ? [c, t] : [t, c]); return s; };
  let AC_S1 = null, AC_S2 = null;
  function lineScore(Hi, m, w, h, smp) {                         // una muestra cada ≥3 px de pantalla a lo largo de cada línea
    let hit = 0, miss = 0, lx = -1e9, ly = -1e9;
    for (const [X, Y] of smp) { const [x, y] = apply(Hi, X, Y); if (!(x >= 2 && y >= 2 && x < w - 2 && y < h - 2)) { lx = -1e9; continue; }
      if (Math.hypot(x - lx, y - ly) < 3) continue; lx = x; ly = y;
      const i = (y | 0) * w + (x | 0); if (m[i] | m[i - 1] | m[i + 1] | m[i - w] | m[i + w] | m[i - w - 1] | m[i - w + 1] | m[i + w - 1] | m[i + w + 1]) hit++; else miss++; }
    return { hit, miss, s: hit - 0.6 * miss };
  }
  function cross(a, b) { const det = Math.cos(a.th) * Math.sin(b.th) - Math.sin(a.th) * Math.cos(b.th); if (Math.abs(det) < 1e-6) return null;
    return [(a.r * Math.sin(b.th) - b.r * Math.sin(a.th)) / det, (Math.cos(a.th) * b.r - Math.cos(b.th) * a.r) / det]; }
  function autoCalib(img, opt = {}) {
    if (!img) return null;
    AC_S1 = AC_S1 || acSamples(0.15); AC_S2 = AC_S2 || acSamples(0.05);
    const P = linePixels(img), { w, h } = P, both = new Uint8Array(w * h);
    for (let i = 0; i < both.length; i++) both[i] = P.hor[i] | P.ver[i];
    const HL = houghLines(P.hor, w, h, 65, 115, 8).sort((a, b) => lYat(b, w / 2) - lYat(a, w / 2));
    const VL = houghLines(P.ver, w, h, 118, 62, 10).sort((a, b) => lXat(a, h * 0.75) - lXat(b, h * 0.75));
    const MH = [0, SB, LEN - SB, LEN], MV = [0, AL, W_D / 2, AL + W_S, W_D];
    let best = null;
    for (let a = 0; a < HL.length; a++) for (let b = a + 1; b < HL.length; b++) for (let c = 0; c < VL.length; c++) for (let d = c + 1; d < VL.length; d++) {
      const p = [cross(HL[a], VL[c]), cross(HL[a], VL[d]), cross(HL[b], VL[c]), cross(HL[b], VL[d])]; if (p.some(q => !q)) continue;
      for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) for (let k = 0; k < 5; k++) for (let l = k + 1; l < 5; l++) {
        const H = homography(p, [[MV[k], MH[i]], [MV[l], MH[i]], [MV[k], MH[j]], [MV[l], MH[j]]]); if (!H) continue;
        const Hi = invert(H); if (!Hi) continue;
        const nb = apply(Hi, W_D / 2, 0), fb = apply(Hi, W_D / 2, LEN), nt = apply(Hi, W_D / 2, NET);
        if (!(fb[1] < nt[1] && nt[1] < nb[1]) || fb[1] < -0.1 * h || nt[1] > h || nt[0] < 0 || nt[0] > w) continue;
        const q = [apply(Hi, AL, 0), apply(Hi, AL + W_S, 0), apply(Hi, AL + W_S, LEN), apply(Hi, AL, LEN)];
        if (!(Math.hypot(q[2][0] - q[3][0], q[2][1] - q[3][1]) < Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]))) continue;
        let area = 0; for (let m = 0; m < 4; m++) area += q[m][0] * q[(m + 1) % 4][1] - q[(m + 1) % 4][0] * q[m][1];
        if (Math.abs(area) / 2 < 0.12 * w * h) continue;
        const sc = lineScore(Hi, both, w, h, AC_S1); if (sc.hit + sc.miss < 20) continue;
        if (!best || sc.s > best.s) best = { H, Hi, s: sc.s };
      }
    }
    if (!best) return opt.debug ? { why: "sin hipótesis", HL: HL.length, VL: VL.length } : null;
    const ref = refineCalib({ H: best.H, Hi: best.Hi, farY: apply(best.Hi, W_D / 2, LEN)[1], err: 0, taps: [] }, img);
    if (opt.debug) return { best, ref, cover: ref ? lineScore(ref.Hi, both, w, h, AC_S2) : null, coverBest: lineScore(best.Hi, both, w, h, AC_S2) };
    if (!ref || ref.support < (opt.minSupport || 0.45)) return opt.debug ? { why: "soporte", ref } : null;
    const fin = lineScore(ref.Hi, both, w, h, AC_S2), cover = fin.hit / Math.max(1, fin.hit + fin.miss);
    if (cover < (opt.minCover || 0.5)) return null;
    return { ...ref, auto: true, cover: +cover.toFixed(2) };
  }
  /* Otra imagen de la misma cámara: ¿sigue encajando? (la cámara tiene que estar quieta) */
  function checkCalib(calib, img) { const r = refineCalib({ ...calib, taps: [] }, img); return !!(r && r.support >= 0.5 && r.moved < 6 * img.width / 640); }

  /* ---------- Bola: color + movimiento ----------
     Medido en los vídeos de la liga (tierra batida, 640×360, revisando a ojo 300 posiciones):
       · la bola tiene saturación media ≥ 0,47 (casi siempre ≥ 0,55) y casi nada se mueve a su alrededor;
       · los falsos positivos eran el cordaje y el marco de la raqueta y el borde de las líneas cuando la
         cámara se mueve: saturación ≤ 0,47 y pegados a algo grande que se mueve.
     Con estos filtros y el ajuste al píxel del movimiento de la cámara, la trayectoria pasa de ~62 % a ~93 %
     de posiciones correctas sin perder bola bien vista. TUNE: umbrales, por si hay que ajustarlos con otros vídeos. */
  const TUNE = { satPx: 0.31, satBlob: 0.45, moving: 0.45, yellow: 0.12, low: 0.6 };
  function hsv(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (!d) return [0, 0, mx];
    let h; if (mx === r) h = 60 * (((g - b) / d) % 6); else if (mx === g) h = 60 * ((b - r) / d + 2); else h = 60 * ((r - g) / d + 4);
    return [h < 0 ? h + 360 : h, d / mx, mx];
  }
  // amarillo fluorescente: tono 26–84° (en 0–360), saturado y luminoso; la tierra batida está en 10–20°
  function isBall(r, g, b, loose) {
    const [h, s, v] = hsv(r, g, b);
    return v >= (loose ? 140 : 165) && s >= (loose ? 0.4 : TUNE.satPx) && h >= 26 && h <= 84;
  }
  /* Desplazamiento global entre dos fotogramas (si el móvil se mueve un poco en la valla).
     Se busca en una versión reducida 1/4 y se devuelve en píxeles reales. */
  function small(g, w, h) { const W = w >> 2, H = h >> 2, s = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) s[y * W + x] = g[(y << 2) * w + (x << 2)];
    return { s, W, H }; }
  function shift(a, b, R = 6) {                  // cuánto hay que mover b para que encaje con a (en la versión reducida)
    let best = [0, 0], bs = Infinity; const { W, H } = a, m = R + 2;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      let sad = 0;
      for (let y = m; y < H - m; y += 2) { const ra = y * W, rb = (y - dy) * W - dx; for (let x = m; x < W - m; x += 2) sad += Math.abs(a.s[ra + x] - b.s[rb + x]); }
      if (sad < bs) { bs = sad; best = [dx, dy]; }
    }
    return [best[0] * 4, best[1] * 4];
  }
  /* Ajuste al píxel alrededor del desplazamiento aproximado: con un error de 2–3 px, las líneas blancas
     «se mueven» y parecen bola. Medido en los vídeos de la liga: era el falso positivo más frecuente. */
  function refineShift(ga, gb, w, h, d, R = 3) {
    let best = d, bs = Infinity; const m = 24;
    for (let dy = d[1] - R; dy <= d[1] + R; dy++) for (let dx = d[0] - R; dx <= d[0] + R; dx++) {
      let sad = 0;
      for (let y = m; y < h - m; y += 4) { const ra = y * w, rb = (y - dy) * w - dx; for (let x = m; x < w - m; x += 4) sad += Math.abs(ga[ra + x] - gb[rb + x]); }
      if (sad < bs) { bs = sad; best = [dx, dy]; }
    }
    return best;
  }
  class BallDetector {
    constructor(opt = {}) { this.diff = opt.diff || 14; this.calib = opt.calib || null; this.scale = opt.scale || 1; this.g1 = this.g2 = this.s1 = this.s2 = null; }
    /* img: {data: RGBA, width, height}; hints: posiciones previstas por el seguimiento [{x,y,r}].
       Devuelve candidatos [{x, y, a, weak?}] en píxeles. «weak»: encontrado solo al buscar cerca de la previsión. */
    process(img, hints) {
      const { data, width: w, height: h } = img, n = w * h, g = new Uint8Array(n);
      for (let i = 0, p = 0; i < n; i++, p += 4) g[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
      const out = [], sm = small(g, w, h);
      if (this.g1 && this.g2 && this.g1.length === n) {
        // compensa el movimiento de la cámara respecto a los dos fotogramas anteriores
        const g1 = this.g1, g2 = this.g2, d1 = refineShift(g, g1, w, h, shift(sm, this.s1)), d2 = refineShift(g, g2, w, h, shift(sm, this.s2));
        const mot = new Uint8Array(n), m = new Uint8Array(n), T = this.diff, Tl = Math.round(T * TUNE.low);
        const diffAt = (x, y) => {                 // el menor de los dos cambios (con el fotograma anterior y el de antes)
          const x1 = x - d1[0], y1 = y - d1[1], x2 = x - d2[0], y2 = y - d2[1];
          if (x1 < 0 || x1 >= w || y1 < 0 || y1 >= h || x2 < 0 || x2 >= w || y2 < 0 || y2 >= h) return 0;
          const v = g[y * w + x]; return Math.min(Math.abs(v - g1[y1 * w + x1]), Math.abs(v - g2[y2 * w + x2]));
        };
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const i = y * w + x, dv = diffAt(x, y); if (dv <= Tl) continue;
          mot[i] = dv > T ? 2 : 1;
          const p = i << 2; if (dv > T && isBall(data[p], data[p + 1], data[p + 2])) m[i] = 1;
        }
        const S = this.scale;
        // ¿va pegado a algo grande que se mueve (jugador, raqueta)? ¿hay más «amarillo» alrededor (cordaje)?
        const surround = (cx, cy, r0) => {
          let moving = 0, yellow = 0, tot = 0;
          for (let r = r0; r <= r0 + 6 * S + 2; r += 2) for (let k = 0; k < 24; k++) {
            const x = Math.round(cx + r * Math.cos(k * Math.PI / 12)), y = Math.round(cy + r * Math.sin(k * Math.PI / 12));
            if (x < 0 || y < 0 || x >= w || y >= h) continue;
            const i = y * w + x, p = i << 2; tot++;
            if (mot[i]) moving++;
            if (isBall(data[p], data[p + 1], data[p + 2], true)) yellow++;
          }
          return { moving: tot ? moving / tot : 1, yellow: tot ? yellow / tot : 1 };
        };
        const blob = (seed, mask, val) => {        // componente conectado desde seed
          const stack = [seed]; let cnt = 0, sx = 0, sy = 0, ss = 0, x0 = w, x1 = 0, y0 = h, y1 = 0; mask[seed] = val;
          while (stack.length) {
            const j = stack.pop(), x = j % w, y = (j / w) | 0, p = j << 2; cnt++; sx += x; sy += y; ss += hsv(data[p], data[p + 1], data[p + 2])[1];
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
            for (const k of [j - 1, j + 1, j - w, j + w, j - w - 1, j - w + 1, j + w - 1, j + w + 1]) if (k >= 0 && k < n && mask[k] === 1) { mask[k] = val; stack.push(k); }
          }
          return { x: sx / cnt, y: sy / cnt, a: cnt, sat: ss / cnt, bw: x1 - x0 + 1, bh: y1 - y0 + 1 };
        };
        const accept = (b, weak) => {
          const big = Math.max(b.bw, b.bh);
          if (b.a < (weak ? 1 : 2) || b.a > 160 * S * S || big > 22 * S || big / Math.min(b.bw, b.bh) >= 4.5) return false;
          if (b.sat < (weak ? Math.min(0.5, TUNE.satBlob) : TUNE.satBlob)) return false;
          if (!this.inRoi(b.x, b.y) || this.onLine(b.x, b.y)) return false;
          const sr = surround(b.x, b.y, big / 2 + 2);
          return sr.moving < (weak ? TUNE.moving * 0.8 : TUNE.moving) && sr.yellow < TUNE.yellow;
        };
        for (let i = 0; i < n; i++) if (m[i] === 1) { const b = blob(i, m, 2); if (accept(b, false)) out.push({ x: b.x, y: b.y, a: b.a }); }
        // búsqueda fina cerca de donde debería estar la bola (lejos se ve muy pequeña y apagada)
        for (const hnt of hints || []) {
          if (out.some(c => Math.hypot(c.x - hnt.x, c.y - hnt.y) < hnt.r)) continue;
          let best = null; const r = Math.round(hnt.r), lm = new Uint8Array(n);
          for (let y = Math.max(0, Math.round(hnt.y) - r); y <= Math.min(h - 1, Math.round(hnt.y) + r); y++) for (let x = Math.max(0, Math.round(hnt.x) - r); x <= Math.min(w - 1, Math.round(hnt.x) + r); x++) {
            const i = y * w + x, p = i << 2; if (mot[i] && isBall(data[p], data[p + 1], data[p + 2], true)) lm[i] = 1;
          }
          for (let y = Math.max(0, Math.round(hnt.y) - r); y <= Math.min(h - 1, Math.round(hnt.y) + r); y++) for (let x = Math.max(0, Math.round(hnt.x) - r); x <= Math.min(w - 1, Math.round(hnt.x) + r); x++) {
            const i = y * w + x; if (lm[i] !== 1) continue;
            const b = blob(i, lm, 2), d = Math.hypot(b.x - hnt.x, b.y - hnt.y);
            if (accept(b, true) && (!best || d < best.d)) best = { ...b, d };
          }
          if (best) out.push({ x: best.x, y: best.y, a: best.a, weak: true });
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
      return cx > -4 && cx < W_D + 4 && cy > -6 && cy < LEN + 8 && y > this.calib.farY - 160 * this.scale;
    }
  }

  /* ---------- Seguimiento: tramos coherentes ---------- */
  class Tracker {
    constructor() { this.active = []; this.done = []; this.minLen = 4; }
    /* dónde debería estar la bola en el fotograma i según los tramos vivos (para buscarla con más detalle) */
    predict(i) {
      return this.active.filter(t => t.v && t.pts.length >= 2 && i - t.pts[t.pts.length - 1][0] <= 3).map(t => {
        const [li, lx, ly] = t.pts[t.pts.length - 1], dt = i - li;
        return { x: lx + t.v[0] * dt, y: ly + t.v[1] * dt, r: 16 + 6 * dt };
      });
    }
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
      // los candidatos «débiles» solo sirven para continuar un tramo, nunca para empezar uno
      cands.forEach((c, k) => { if (!used.has(k) && !c.weak) next.push({ pts: [[i, c.x, c.y]] }); });
      this.active = next;
      // posición actual: el tramo confirmado más largo que siga vivo
      const live = this.active.filter(t => t.pts.length >= this.minLen && t.pts[t.pts.length - 1][0] === i).sort((a, b) => b.pts.length - a.pts.length)[0];
      return live ? live.pts[live.pts.length - 1] : null;
    }
  }

  /* ---------- Eventos: botes y golpes (con 2 fotogramas de retraso) ---------- */
  class EventDetector {
    constructor(calib) { this.calib = calib; this.buf = []; this.events = []; this.hist = []; }
    /* ¿Es una bola parada? (las de repuesto en el suelo, o una que rueda). Una bola que viene de cara a la cámara
       también se mueve poco en la imagen, pero solo un instante (< 1 s); una parada sigue en el mismo sitio 1,5 s.
       Medido en vídeos de la liga: en juego, en 1,5 s la bola recorre siempre > 100 px (a 640×360); las paradas < 50. */
    still() {
      const h = this.hist; if (h.length < 25) return null;
      const q = (v, f) => v[Math.floor(f * (v.length - 1))];          // percentiles: un punto suelto no estropea la medida
      const xs = h.map(p => p[1]).sort((a, b) => a - b), ys = h.map(p => p[2]).sort((a, b) => a - b);
      const box = [q(xs, 0.1), q(xs, 0.9), q(ys, 0.1), q(ys, 0.9)];
      return Math.max(box[1] - box[0], box[3] - box[2]) < 50 * (this.scale || 1) ? box : null;
    }
    push(p) {                                       // p: [i,x,y] o null
      if (!p) return null;
      this.hist.push(p); while (this.hist.length && p[0] - this.hist[0][0] > 45) this.hist.shift();
      const box = this.still(); this.isStill = !!box;
      if (box) {
        // los «botes» y «golpes» que salieron de esta bola antes de saber que estaba parada se anulan (e.void)
        const m = 12 * (this.scale || 1), from = this.hist[0][0];
        for (const e of this.events) if (e.i >= from && e.x > box[0] - m && e.x < box[1] + m && e.y > box[2] - m && e.y < box[3] + m) e.void = true;
        this.buf = []; return null;
      }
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
     Sigue el punto como un árbitro: quién golpeó el último, dónde bota y cuántas veces.
     Recibe los eventos del punto y el contexto del marcador; devuelve una propuesta
     { w: "near"|"far"|null, kind: "punto"|"falta"|"falta?", ace?, why, conf: "alta"|"media"|"baja" }.
     Reglas que aplica (individuales):
       saque  → el primer bote tiene que caer en el cuadro cruzado; si cae en su campo, no pasó la red (falta)
       peloteo → cada bola tiene que pasar la red y botar dentro de la pista de individuales del rival;
                 si bota fuera, punto para el rival del que golpeó; si bota dos veces sin respuesta, punto para el que golpeó
       al final → si el saque bota dentro y nadie la toca, es un saque directo (ace)
     Sobre la línea (±5 cm) o sin ver el golpe de saque, nunca decide con seguridad.
     El tiempo también cuenta (ctx.fps, ctx.start = fotograma en que empezó el punto):
       · un saque bota antes de FLY s; si el primer bote llega más tarde, no se vio el saque y no se juzga como saque
       · si pasan más de GAP s sin ningún evento, se ha perdido la bola: no se sabe quién golpeó y se espera al siguiente golpe */
  const LINE = 0.05, CLEAR = 0.15, FLY = 1.6, GAP = 2.5, EARLY = 2.5, FAR = 2.5;
  function judge(events, ctx) {
    const { serverSide, deuce, coverage } = ctx;   // coverage: fracción de fotogramas del punto con bola seguida (0–1)
    const fps = ctx.fps || 30, sideOf = e => (e.g[1] < NET ? "near" : "far");
    const other = s => (s === "near" ? "far" : "near");
    let ev = events.filter(e => (e.kind === "bote" || e.kind === "golpe") && !e.void).sort((a, b) => a.i - b.i);
    const t0 = ctx.start != null ? ctx.start : ev.length ? ev[0].i : 0;
    // el punto empieza en el golpe de saque: lo de antes (botar la bola, el lanzamiento) no cuenta
    const srvHit = ev.findIndex(e => e.kind === "golpe" && sideOf(e) === serverSide);
    let serve = true, seenServe = srvHit >= 0;
    if (seenServe) {
      const at = ev[srvHit].i; ev = ev.slice(srvHit + 1);
      const b = ev.find(e => e.kind === "bote");
      if (b && b.i - at > FLY * fps) { serve = false; seenServe = false; }       // ese bote ya no es el del saque
    } else {
      const k = ev.findIndex(e => e.kind === "bote" && sideOf(e) !== serverSide);
      // sin ver el golpe: el primer bote en el otro campo solo es el del saque si llega al principio del punto
      if (k >= 0 && ev[k].i - t0 <= EARLY * fps) ev = ev.slice(k); else serve = false;
    }
    let lost = !serve, broke = !serve;                     // lost: no sabemos quién golpeó la última bola
    // confianza: baja un escalón si se vio poca bola, no se vio el saque o se perdió la bola por el camino
    const q = c => {
      const ok = coverage >= 0.65 && seenServe && !broke;
      return ok ? c : c === "alta" ? "media" : "baja";
    };
    if (!ev.some(e => e.kind === "bote")) return { w: null, why: "No he visto ningún bote", conf: "baja" };
    let hitter = lost ? null : serverSide, bounces = 0, prev = null;
    for (const e of ev) {
      const s = sideOf(e);
      if (prev != null && e.i - prev > GAP * fps) { lost = broke = true; hitter = null; serve = false; }
      prev = e.i;
      if (e.kind === "golpe") {
        if (serve) continue;                               // nadie puede golpear el saque antes de que bote
        if (s === hitter && bounces === 0) continue;       // el mismo jugador otra vez sin bote: es la misma jugada
        hitter = s; bounces = 0; lost = false; continue;
      }
      // bote
      if (lost) continue;                                  // no sabemos de quién era esta bola
      if (serve) {
        if (s === serverSide) return { w: null, kind: "falta", why: "El saque no pasa la red", conf: q("media") };
        const mb = margin(e.g[0], e.g[1], ...serviceBox(serverSide, deuce));
        // sin ver el golpe de saque, o a más de FAR m del cuadro, ese «bote» puede ser otra cosa (bola de repuesto, el bote antes de sacar): solo se pregunta
        if (mb < -CLEAR) return { w: null, kind: "falta", why: `Saque fuera del cuadro (${Math.round(-mb * 100)} cm)`, conf: !seenServe || -mb > FAR ? "baja" : q(mb < -0.4 ? "alta" : "media") };
        if (mb < LINE) return { w: null, kind: "falta?", why: "Saque sobre la línea: revisa", conf: "baja" };
        serve = false; bounces = 1; continue;
      }
      if (s === hitter) return { w: other(hitter), kind: "punto", why: "La bola no pasa la red", conf: q("media") };
      if (bounces === 0) {
        const m = margin(e.g[0], e.g[1], AL, AL + W_S, s === "near" ? 0 : NET, s === "near" ? NET : LEN);
        if (m < -CLEAR) return { w: s, kind: "punto", why: `Bola fuera (${Math.round(-m * 100)} cm)`, conf: q(m < -0.5 ? "alta" : "media") };
        if (m < LINE) return { w: null, kind: "punto", why: "Bola sobre la línea: revisa", conf: "baja" };
        bounces = 1; continue;
      }
      return { w: hitter, kind: "punto", why: "Doble bote", conf: q("media") };
    }
    if (serve) return { w: null, why: "No he visto botar el saque", conf: "baja" };
    if (lost || !hitter) return { w: null, why: "He perdido la bola antes del final del punto", conf: "baja" };
    if (!broke && bounces === 1 && hitter === serverSide && !ev.some(e => e.kind === "golpe" && sideOf(e) !== serverSide))
      return { w: serverSide, kind: "punto", ace: true, why: "Saque directo: nadie la toca", conf: coverage >= 0.8 && seenServe ? "media" : "baja" };
    if (bounces === 1) return { w: hitter, kind: "punto", why: "Bota dentro y nadie la devuelve", conf: "baja" };
    return { w: null, why: "No veo dónde bota la última bola", conf: "baja" };
  }

  return { W_D, W_S, LEN, NET, SB, AL, CALIB, homography, invert, apply, calibrate, refineCalib, autoCalib, checkCalib, _ac: { linePixels, houghLines, lYat, lXat }, courtLines, isBall, BallDetector, Tracker, EventDetector, serviceBox, judge, inSingles, TUNE };
});
