/* Pruebas de la geometría y del juez del punto (lógica pura, sin vídeo): node tests/ai-vision.test.js
   Las pruebas con vídeo real están en tests/ai-vision-video.js */
const V = require("../ai-vision.js");
const assert = require("assert");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("✓", name); };
// una cámara ficticia: proyección de la pista (metros) a píxeles con perspectiva
const Hcam = [[60, 0, 180], [0, -15, 470], [0, 0.04, 1]];
const toPx = (x, y) => V.apply(Hcam, x, y);
const taps = V.CALIB.map(c => toPx(c.m[0], c.m[1]));

t("homografía: ida y vuelta", () => {
  const c = V.calibrate(taps); assert.ok(c);
  const [x, y] = V.apply(c.H, ...toPx(3, 7)); assert.ok(Math.abs(x - 3) < 1e-6 && Math.abs(y - 7) < 1e-6);
});
t("calibración con un punto que no se ve (saltado)", () => { const tp = [...taps]; tp[0] = null; tp[4] = null; assert.ok(V.calibrate(tp)); });
t("calibración rechaza toques incoherentes", () => {
  const tp = [...taps]; tp[3] = [tp[3][0] + 120, tp[3][1] - 60]; assert.strictEqual(V.calibrate(tp), null);
  assert.strictEqual(V.calibrate([taps[0], taps[1], null, null, null, null]), null);       // solo 2 puntos
});
t("color de bola: amarillo fluorescente sí, tierra y línea no", () => {
  assert.ok(V.isBall(230, 240, 90)); assert.ok(!V.isBall(200, 95, 60)); assert.ok(!V.isBall(250, 245, 235));
});
const ev = (i, kind, x, y) => ({ i, kind, g: [x, y], x: 0, y: 0 });
const NEAR_DEUCE_BOX_X = 3.0, FAR_Y = 15;   // saque desde cerca, lado de iguales → cuadro izquierdo del otro campo
t("saque dentro y bola fuera del rival → punto del que saca", () => {
  const r = V.judge([ev(0, "golpe", 7, -0.3), ev(20, "bote", NEAR_DEUCE_BOX_X, FAR_Y), ev(40, "golpe", 4, 22), ev(60, "bote", 0.2, 5)], { serverSide: "near", deuce: true, coverage: 0.9 });
  assert.strictEqual(r.w, "near"); assert.strictEqual(r.conf, "alta");
});
t("saque fuera del cuadro → falta", () => {
  const r = V.judge([ev(0, "golpe", 7, -0.3), ev(20, "bote", 8, FAR_Y)], { serverSide: "near", deuce: true, coverage: 0.9 });
  assert.strictEqual(r.kind, "falta");
});
t("poca visibilidad baja la confianza", () => {
  const r = V.judge([ev(0, "golpe", 7, -0.3), ev(20, "bote", NEAR_DEUCE_BOX_X, FAR_Y), ev(40, "golpe", 4, 22), ev(60, "bote", 0.2, 5)], { serverSide: "near", deuce: true, coverage: 0.3 });
  assert.notStrictEqual(r.conf, "alta");
});
t("sin botes: no se inventa nada", () => { const r = V.judge([], { serverSide: "near", deuce: true, coverage: 1 }); assert.strictEqual(r.w, null); assert.strictEqual(r.conf, "baja"); });
t("doble bote en el mismo lado → punto del otro", () => {
  const r = V.judge([ev(0, "golpe", 7, -0.3), ev(20, "bote", 3, 15), ev(30, "bote", 3.5, 19)], { serverSide: "near", deuce: true, coverage: 0.9 });
  assert.strictEqual(r.w, "near");
});
// ---- el juez entiende el juego ----
const J = (evs, cov = 0.9, extra = {}) => V.judge(evs, { serverSide: "near", deuce: true, coverage: cov, ...extra });
const SRV = ev(0, "golpe", 7, -0.3), IN_BOX = ev(20, "bote", 3, 15);
t("saque a la red (bota en su campo) → falta", () => { const r = J([SRV, ev(15, "bote", 6, 8)]); assert.strictEqual(r.kind, "falta"); });
t("saque sobre la línea → no decide", () => { const r = J([SRV, ev(20, "bote", 3, V.LEN - V.SB + 0.02)]); assert.strictEqual(r.conf, "baja"); });
t("resto a la red → punto del que saca", () => { const r = J([SRV, IN_BOX, ev(35, "golpe", 3, 21), ev(45, "bote", 4, 18)]); assert.strictEqual(r.w, "near"); assert.match(r.why, /red/); });
t("intercambio largo y bola fuera de fondo → punto del que no la tiró", () => {
  const r = J([SRV, IN_BOX, ev(35, "golpe", 3, 21), ev(50, "bote", 5, 6), ev(60, "golpe", 5, 1), ev(75, "bote", 5, V.LEN + 0.8)]);
  assert.strictEqual(r.w, "far"); assert.match(r.why, /fuera/);
});
t("pasillo de dobles cuenta como fuera (individuales)", () => {
  const r = J([SRV, IN_BOX, ev(35, "golpe", 3, 21), ev(50, "bote", V.AL - 0.7, 6)]);
  assert.strictEqual(r.w, "near");
});
t("saque directo → ace del que saca", () => { const r = J([SRV, IN_BOX]); assert.strictEqual(r.w, "near"); assert.ok(r.ace); });
t("sin ver el golpe de saque nunca es «alta»", () => { const r = J([IN_BOX, ev(35, "golpe", 3, 21), ev(50, "bote", 0.2, 5)]); assert.notStrictEqual(r.conf, "alta"); });
// ---- el tiempo cuenta: casos sacados de vídeos reales de la liga (cámara en mano, bola vista a ratos) ----
t("un bote a mitad de punto no se toma por el del saque", () => {
  // saca el de lejos y no se ve el golpe; el primer bote visto llega a los 14,8 s, fuera del cuadro
  const r = V.judge([ev(303, "golpe", 7.6, 2.4), ev(445, "bote", 6.2, -0.4), ev(483, "bote", 7.7, 0.1), ev(605, "golpe", 4, 0.7)], { serverSide: "far", deuce: true, coverage: 0.06, start: 0, fps: 30 });
  assert.notStrictEqual(r.kind, "falta"); assert.strictEqual(r.conf, "baja");
});
t("vídeo real (8 dic.): bote falso antes de sacar, sin ver el saque → solo pregunta", () => {
  // saca el de lejos; la IA «ve» un bote a 1,2 s junto al fondo cercano (no había bola en juego) y luego otros
  const r = V.judge([ev(37, "bote", 9.88, -0.18), ev(50, "bote", 8.84, 6.15), ev(71, "bote", 8.35, 6.58), ev(121, "bote", 10.36, 5.68)], { serverSide: "far", deuce: true, coverage: 0.28, start: 0, fps: 30 });
  assert.strictEqual(r.w, null); assert.strictEqual(r.conf, "baja");
});
t("saque visto pero bota a más de 2,5 m del cuadro: no se cree, pregunta", () => {
  const r = V.judge([ev(0, "golpe", 7, -0.3), ev(20, "bote", 1, V.LEN - 1)], { serverSide: "near", deuce: true, coverage: 0.9, start: 0, fps: 30 });
  assert.strictEqual(r.conf, "baja");
});
t("golpe de saque visto pero su bote llega 18 s después: no es falta de saque", () => {
  const r = V.judge([ev(112, "golpe", 5, 0.5), ev(661, "bote", 6.3, 2.5), ev(668, "bote", 6.1, 4)], { serverSide: "near", deuce: true, coverage: 0.3, start: 0, fps: 30 });
  assert.notStrictEqual(r.kind, "falta"); assert.strictEqual(r.w, null);
});
t("si se pierde la bola, solo se juzga desde el siguiente golpe", () => {
  // saque y resto bien; 4 s sin ver nada; luego el de cerca golpea y la bola bota fuera del fondo contrario
  const r = J([SRV, IN_BOX, ev(35, "golpe", 3, 21), ev(155, "bote", 5, 6), ev(170, "golpe", 5, 1), ev(185, "bote", 5, V.LEN + 0.8)]);
  assert.strictEqual(r.w, "far"); assert.notStrictEqual(r.conf, "alta");
});
t("si se pierde la bola y no hay más golpes, no se inventa el ganador", () => {
  const r = J([SRV, IN_BOX, ev(35, "golpe", 3, 21), ev(160, "bote", 5, 6), ev(175, "bote", 5, 7)]);
  assert.strictEqual(r.w, null); assert.strictEqual(r.conf, "baja");
});
t("los fotogramas por segundo cuentan: 40 fotogramas a 10 fps son 4 s", () => {
  const r = J([SRV, ev(40, "bote", 3, 15)], 0.9, { fps: 10 });
  assert.notStrictEqual(r.ace, true); assert.strictEqual(r.conf, "baja");
});
t("una bola parada en el suelo no genera botes ni golpes", () => {
  const E = new V.EventDetector(null);
  for (let i = 0; i < 90; i++) E.push([i, 300 + Math.sin(i) * 4 + i * 0.4, 250 + Math.cos(i * 1.7) * 5]);   // tiembla y deriva, como con la cámara en mano
  E.push([90, 520, 140]); E.push([91, 300 + 36, 250]);                                                     // y un punto suelto no lo estropea
  const n = E.events.filter(e => !e.void).length;
  assert.strictEqual(E.isStill, true); assert.strictEqual(n, 0, `${n} eventos falsos`);
});
t("una bola en juego no se toma por parada", () => {
  const E = new V.EventDetector(null);
  for (let i = 0; i < 45; i++) E.push([i, 100 + i * 6, 80 + Math.abs(22 - i) * 5]);   // cruza la pista y bota
  assert.strictEqual(E.isStill, false);
});
t("botar la bola antes de sacar no cuenta", () => { const r = J([ev(-30, "bote", 7, -0.5), ev(-20, "bote", 7, -0.5), SRV, IN_BOX, ev(35, "golpe", 3, 21), ev(50, "bote", 0.2, 5)]); assert.strictEqual(r.w, "near"); assert.strictEqual(r.conf, "alta"); });
// ---- ajuste fino a las líneas: imagen sintética con las líneas pintadas y toques con error ----
t("el ajuste a las líneas corrige toques imprecisos", () => {
  const w = 640, h = 360, data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { data[i * 4] = 190; data[i * 4 + 1] = 95; data[i * 4 + 2] = 60; data[i * 4 + 3] = 255; }   // tierra batida
  const Hc = [[50, 32, 40], [0, -5.78, 340], [0, 0.1, 1]], P = (x, y) => V.apply(Hc, x, y);
  for (const [[ax, ay], [bx, by]] of V.courtLines().slice(0, 9)) for (let k = 0; k <= 600; k++) {
    const [x, y] = P(ax + (bx - ax) * k / 600, ay + (by - ay) * k / 600);
    for (let dx = 0; dx <= 1; dx++) for (let dy = 0; dy <= 1; dy++) { const X = Math.round(x) + dx, Y = Math.round(y) + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const i = (Y * w + X) * 4; data[i] = data[i + 1] = data[i + 2] = 235; }
  }
  const good = V.calibrate(V.CALIB.map(c => P(c.m[0], c.m[1])));
  const noisy = V.calibrate(V.CALIB.map((c, k) => { const [x, y] = P(c.m[0], c.m[1]); return [x + [4, -5, 3, -4, 5, -3][k], y + [-3, 4, 5, -4, -2, 3][k]]; }));
  assert.ok(good && noisy);
  const r = V.refineCalib(noisy, { data, width: w, height: h }); assert.ok(r && r.refined, "no se ha ajustado");
  const err = c => { const p = V.apply(c.H, ...P(V.AL, V.LEN)); return Math.hypot(p[0] - V.AL, p[1] - V.LEN); };   // esquina del fondo lejano, en metros
  assert.ok(err(r) < err(noisy) / 2, `antes ${err(noisy).toFixed(2)} m, después ${err(r).toFixed(2)} m`);
});
t("sin líneas visibles no se inventa el ajuste", () => {
  const w = 640, h = 360, data = new Uint8ClampedArray(w * h * 4).fill(120);
  assert.strictEqual(V.refineCalib(V.calibrate(taps), { data, width: w, height: h }), null);
});
t("la bola de verdad sí, el cordaje de la raqueta no (saturación)", () => {
  assert.ok(V.isBall(230, 220, 70)); assert.ok(!V.isBall(205, 190, 160));
});
// ---- calibración automática (sin toques): pista sintética en tierra batida, con ruido y un jugador encima ----
t("calibración automática: encuentra la pista sola y encaja al píxel", () => {
  const w = 640, h = 360, data = new Uint8ClampedArray(w * h * 4);
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < w * h; i++) { const n = (rnd() - 0.5) * 24; data[i * 4] = 190 + n; data[i * 4 + 1] = 95 + n / 2; data[i * 4 + 2] = 60 + n / 3; data[i * 4 + 3] = 255; }
  for (let y = 0; y < 40; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; data[i] = data[i + 1] = data[i + 2] = 70; }   // valla oscura arriba
  const Hc = [[50, 32, 40], [0, -5.78, 340], [0, 0.1, 1]], P = (x, y) => V.apply(Hc, x, y);
  for (const [[ax, ay], [bx, by]] of V.courtLines().slice(0, 9)) for (let k = 0; k <= 800; k++) {
    const [x, y] = P(ax + (bx - ax) * k / 800, ay + (by - ay) * k / 800);
    for (let dx = 0; dx <= 1; dx++) for (let dy = 0; dy <= 1; dy++) { const X = Math.round(x) + dx, Y = Math.round(y) + dy; if (X < 0 || Y < 40 || X >= w || Y >= h) continue; const i = (Y * w + X) * 4; data[i] = data[i + 1] = data[i + 2] = 235; }
  }
  for (let y = 200; y < 300; y++) for (let x = 300; x < 330; x++) { const i = (y * w + x) * 4; data[i] = 30; data[i + 1] = 40; data[i + 2] = 90; }   // un jugador tapando líneas
  const c = V.autoCalib({ data, width: w, height: h });
  assert.ok(c && c.auto, "no ha encontrado la pista");
  const Hi = Hc; let worst = 0;                                             // Hc: metros → píxeles
  for (const [X, Y] of [[V.AL, 0], [V.AL + V.W_S, 0], [V.AL, V.LEN], [V.AL + V.W_S, V.LEN], [V.W_D / 2, V.SB]]) { const a = V.apply(c.Hi, X, Y), b = V.apply(Hi, X, Y); worst = Math.max(worst, Math.hypot(a[0] - b[0], a[1] - b[1])); }
  assert.ok(worst < 2, `error ${worst.toFixed(1)} px`);
});
t("calibración automática: líneas rosadas y finas sobre tierra muy roja (caso real del club)", () => {
  const w = 640, h = 360, data = new Uint8ClampedArray(w * h * 4);
  let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < w * h; i++) { const n = (rnd() - 0.5) * 14; data[i * 4] = 190 + n; data[i * 4 + 1] = 60 + n / 3; data[i * 4 + 2] = 35 + n / 4; data[i * 4 + 3] = 255; }   // S≈0,8
  for (let y = 0; y < 40; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; data[i] = data[i + 1] = data[i + 2] = 60; }
  const Hc = [[50, 32, 40], [0, -5.78, 340], [0, 0.1, 1]], P = (x, y) => V.apply(Hc, x, y);
  for (const [[ax, ay], [bx, by]] of V.courtLines().slice(0, 9)) for (let k = 0; k <= 800; k++) {
    const [x, y] = P(ax + (bx - ax) * k / 800, ay + (by - ay) * k / 800), X = Math.round(x), Y = Math.round(y);
    if (X < 0 || Y < 40 || X >= w || Y >= h) continue; const i = (Y * w + X) * 4; data[i] = 230; data[i + 1] = 150; data[i + 2] = 95;   // línea de 1 px, rosada (S≈0,6)
  }
  const c = V.autoCalib({ data, width: w, height: h });
  assert.ok(c && c.auto, "no ha encontrado la pista con líneas rosadas");
  let worst = 0; for (const [X, Y] of [[V.AL, 0], [V.AL + V.W_S, 0], [V.AL, V.LEN], [V.AL + V.W_S, V.LEN]]) { const a = V.apply(c.Hi, X, Y), b = V.apply(Hc, X, Y); worst = Math.max(worst, Math.hypot(a[0] - b[0], a[1] - b[1])); }
  assert.ok(worst < 2.5, `error ${worst.toFixed(1)} px`);
});
t("calibración automática: sin pista no se inventa nada", () => {
  const w = 640, h = 360, data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { data[i * 4] = 190; data[i * 4 + 1] = 95; data[i * 4 + 2] = 60; data[i * 4 + 3] = 255; }
  assert.strictEqual(V.autoCalib({ data, width: w, height: h }), null);
});
console.log(n + " pruebas de visión superadas");
