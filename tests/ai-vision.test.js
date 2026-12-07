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
console.log(n + " pruebas de visión superadas");
