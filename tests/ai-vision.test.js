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
console.log(n + " pruebas de visión superadas");
