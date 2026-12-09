/* =====================================================================
   TLC · Mapa de calor «a vista de dron» sobre una pista de tierra batida
   Se dibuja en canvas: tierra con las marcas del barrido, líneas blancas a su ancho real,
   red con su sombra y el calor de cada jugador en su mitad (difuminado, con una escala
   que resalta sobre la tierra). Sin imágenes externas: todo se genera aquí.
   ===================================================================== */
(function (root) {
  "use strict";
  const W_D = 10.97, W_S = 8.23, LEN = 23.77, NET = LEN / 2, AL = (W_D - W_S) / 2, SB = 11.885 - 6.40;
  const MX = 3.6, MY = 5.2;                                  // espacio alrededor de la pista (m)
  let seed = 1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // escala del calor: azul profundo → cian → lima → amarillo → blanco (resalta sobre el naranja)
  const RAMP = [[0, [20, 40, 120, 0]], [0.15, [30, 90, 220, 130]], [0.38, [40, 200, 230, 195]], [0.6, [150, 240, 90, 220]], [0.84, [255, 225, 50, 235]], [0.95, [255, 150, 40, 245]], [1, [255, 245, 220, 250]]];
  const ramp = t => { for (let i = 1; i < RAMP.length; i++) if (t <= RAMP[i][0]) { const [a, ca] = RAMP[i - 1], [b, cb] = RAMP[i], k = (t - a) / (b - a); return ca.map((v, j) => v + (cb[j] - v) * k); } return RAMP[RAMP.length - 1][1]; };

  /* heats: { left: [256], right: [256] } (rejilla 16×16 de 1 m, x −2,5…13,5, y −4…12, vista desde el fondo de cada uno) */
  function render(heats, opt = {}) {
    const S = opt.scale || 26, Wm = LEN + 2 * MY, Hm = W_D + 2 * MX, w = Math.round(Wm * S), h = Math.round(Hm * S);
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const g = cv.getContext("2d");
    const P = (Y, X) => [(Y + MY) * S, (X + MX) * S];        // metros (largo Y, ancho X) → píxeles; la pista en horizontal
    seed = 7;
    // --- tierra alrededor (algo más oscura y gastada) y pista ---
    const bg = g.createLinearGradient(0, 0, w, h); bg.addColorStop(0, "#a9502c"); bg.addColorStop(1, "#9a4626"); g.fillStyle = bg; g.fillRect(0, 0, w, h);
    const cg = g.createRadialGradient(w / 2, h / 2, h * 0.15, w / 2, h / 2, w * 0.6); cg.addColorStop(0, "rgba(206,110,64,.95)"); cg.addColorStop(0.7, "rgba(190,96,52,.6)"); cg.addColorStop(1, "rgba(160,72,38,0)");
    g.fillStyle = cg; g.fillRect(0, 0, w, h);
    // marcas del barrido (arcos largos y suaves) y granulado
    g.lineCap = "round";
    // pasadas de la estera: bandas anchas en arco, casi imperceptibles, como se ven desde un dron
    for (let k = 0; k < 26; k++) {
      const cx = rnd() * w, cy = (rnd() < 0.5 ? -1 : 1) * h * (0.6 + rnd() * 1.4) + h / 2, r = Math.hypot(w, h) * (0.5 + rnd() * 0.6);
      g.strokeStyle = rnd() < 0.55 ? `rgba(240,170,120,${0.035 + rnd() * 0.035})` : `rgba(110,40,15,${0.03 + rnd() * 0.035})`;
      g.lineWidth = S * (0.9 + rnd() * 1.6); g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
    }
    const img = g.getImageData(0, 0, w, h), d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      let n = (rnd() - 0.5) * 16;                                // grano fino
      if (rnd() < 0.012) n += (rnd() < 0.5 ? -1 : 1) * (20 + rnd() * 25);   // motas (piedrecitas, huellas)
      d[i] += n; d[i + 1] += n * 0.82; d[i + 2] += n * 0.62; }
    g.putImageData(img, 0, 0);
    // huellas y zonas gastadas detrás de los fondos (más claras, como en la tierra real)
    for (const Y of [-1.2, LEN + 1.2]) for (let k = 0; k < 3; k++) {
      const [x, y] = P(Y + (rnd() - 0.5) * 1.2, W_D / 2 + (rnd() - 0.5) * 5), r = S * (1.4 + rnd() * 1.4), rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, "rgba(230,150,100,.22)"); rg.addColorStop(1, "rgba(230,150,100,0)"); g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    }
    // --- calor de cada jugador (en su mitad) ---
    const heatLayer = (heat, side) => {
      if (!heat || !heat.some(Boolean)) return;
      const hc = document.createElement("canvas"); hc.width = w; hc.height = h; const hg = hc.getContext("2d"), max = Math.max(...heat);
      hg.globalCompositeOperation = "lighter";
      for (let r = 0; r < 16; r++) for (let c = 0; c < 16; c++) {
        const v = heat[r * 16 + c]; if (!v) continue;
        const Xo = c - 2.5 + 0.5, Yo = r - 4 + 0.5;                                    // en la vista de su fondo
        const [x, y] = side === "left" ? P(Yo, Xo) : P(LEN - Yo, W_D - Xo);
        const a = Math.min(1, 0.12 + 0.88 * Math.sqrt(v / max)), rad = S * 1.8, rg = hg.createRadialGradient(x, y, 0, x, y, rad);
        rg.addColorStop(0, `rgba(0,0,0,${(a * 0.3).toFixed(3)})`); rg.addColorStop(0.5, `rgba(0,0,0,${(a * 0.16).toFixed(3)})`); rg.addColorStop(1, "rgba(0,0,0,0)"); hg.fillStyle = rg; hg.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
      const hd = hg.getImageData(0, 0, w, h), q = hd.data; let amax = 1;
      for (let i = 3; i < q.length; i += 4) if (q[i] > amax) amax = q[i];
      for (let i = 0; i < q.length; i += 4) { const t = q[i + 3] / amax; if (t < 0.04) { q[i + 3] = 0; continue; } const c = ramp(t); q[i] = c[0]; q[i + 1] = c[1]; q[i + 2] = c[2]; q[i + 3] = c[3] * Math.min(1, t * 3); }
      hg.putImageData(hd, 0, 0); g.drawImage(hc, 0, 0);
    };
    heatLayer(heats.left, "left"); heatLayer(heats.right, "right");
    // --- líneas (5 cm; fondos 10 cm), con una sombra muy leve ---
    const line = (Y1, X1, Y2, X2, wm) => {
      const [a, b] = P(Y1, X1), [c, e] = P(Y2, X2);
      g.strokeStyle = "rgba(60,20,5,.25)"; g.lineWidth = Math.max(1.5, wm * S) + 1.2; g.beginPath(); g.moveTo(a + 1, b + 1); g.lineTo(c + 1, e + 1); g.stroke();
      g.strokeStyle = "rgba(250,246,236,.95)"; g.lineWidth = Math.max(1.2, wm * S); g.beginPath(); g.moveTo(a, b); g.lineTo(c, e); g.stroke();
    };
    g.lineCap = "butt";
    line(0, 0, 0, W_D, 0.1); line(LEN, 0, LEN, W_D, 0.1);
    line(0, 0, LEN, 0, 0.05); line(0, W_D, LEN, W_D, 0.05); line(0, AL, LEN, AL, 0.05); line(0, AL + W_S, LEN, AL + W_S, 0.05);
    line(SB, AL, SB, AL + W_S, 0.05); line(LEN - SB, AL, LEN - SB, AL + W_S, 0.05); line(SB, W_D / 2, LEN - SB, W_D / 2, 0.05);
    line(0, W_D / 2 - 0.1, 0, W_D / 2 + 0.1, 0.2); line(LEN, W_D / 2 - 0.1, LEN, W_D / 2 + 0.1, 0.2);   // marcas centrales
    // --- red: sombra, malla, cinta y postes ---
    const [nx, ny0] = P(NET, -0.914), [, ny1] = P(NET, W_D + 0.914);
    const sh = g.createLinearGradient(nx, 0, nx + S * 0.6, 0); sh.addColorStop(0, "rgba(40,12,2,.26)"); sh.addColorStop(1, "rgba(40,12,2,0)");
    g.fillStyle = sh; g.fillRect(nx + S * 0.06, ny0, S * 0.6, ny1 - ny0);
    g.strokeStyle = "rgba(25,25,25,.75)"; g.lineWidth = S * 0.12; g.beginPath(); g.moveTo(nx, ny0); g.lineTo(nx, ny1); g.stroke();
    g.strokeStyle = "rgba(255,255,255,.95)"; g.lineWidth = S * 0.07; g.beginPath(); g.moveTo(nx, ny0); g.lineTo(nx, ny1); g.stroke();
    g.fillStyle = "#2a2a2a"; for (const y of [ny0, ny1]) { g.beginPath(); g.arc(nx, y, S * 0.16, 0, 7); g.fill(); }
    // viñeta de cámara
    const vg = g.createRadialGradient(w / 2, h / 2, h * 0.35, w / 2, h / 2, w * 0.7); vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(0,0,0,.28)"); g.fillStyle = vg; g.fillRect(0, 0, w, h);
    return cv.toDataURL("image/jpeg", 0.86);
  }
  root.TLCCourtHeat = { render, RAMP };
})(typeof self !== "undefined" ? self : this);
