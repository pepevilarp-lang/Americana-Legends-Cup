/* Jugadores: un «jugador» sintético que se mueve por una pista vista desde detrás del fondo */
const assert = require("assert");
const V = require("../ai-vision.js"), { PlayerTracker } = require("../ai-players.js");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("✓ " + name); };
const w = 640, h = 360, Hc = [[50, 32, 40], [0, -5.78, 340], [0, 0.1, 1]];           // metros → píxeles
const calib = { Hi: Hc, H: V.invert(Hc) };
function scene(px, py) {                                       // pista de tierra + un jugador (rectángulo azul) con los pies en (px,py) metros
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { data[i * 4] = 190; data[i * 4 + 1] = 95; data[i * 4 + 2] = 60; data[i * 4 + 3] = 255; }
  if (px != null) { const [fx, fy] = V.apply(Hc, px, py), ppm = Math.hypot(...[0, 1].map(k => V.apply(Hc, px + 0.5, py)[k] - V.apply(Hc, px - 0.5, py)[k])), hh = 1.75 * ppm, ww = 0.5 * ppm;
    for (let y = Math.round(fy - hh); y < fy; y++) for (let x = Math.round(fx - ww / 2); x < fx + ww / 2; x++) { if (x < 0 || y < 0 || x >= w || y >= h) continue; const i = (y * w + x) * 4; data[i] = 30; data[i + 1] = 50; data[i + 2] = 160; } }
  return { data, width: w, height: h };
}
t("sigue a un jugador y mide la distancia que corre", () => {
  const tr = new PlayerTracker(calib);
  for (let k = 0; k < 15; k++) tr.push(scene(null), k * 100);                     // fondo vacío
  for (let k = 0; k <= 40; k++) tr.push(scene(1.5 + 8 * k / 40, -0.5), 1500 + k * 100);   // corre 8 m en 4 s por el fondo
  const s = tr.stats();
  assert.ok(Math.abs(s.near.dist - 8) < 1.6, `distancia ${s.near.dist} m`);
  assert.ok(s.near.vmax > 1.4 && s.near.vmax < 3, `velocidad ${s.near.vmax} m/s`);
  assert.strictEqual(s.far.seen, 0);
});
t("un jugador quieto no suma metros (el temblor no cuenta)", () => {
  const tr = new PlayerTracker(calib);
  for (let k = 0; k < 15; k++) tr.push(scene(null), k * 100);
  for (let k = 0; k < 50; k++) tr.push(scene(5 + (k % 2) * 0.08, 1 + (k % 3) * 0.05), 1500 + k * 100);
  assert.ok(tr.stats().near.dist < 0.8, `ha sumado ${tr.stats().near.dist} m`);
});
t("fuera de la pista no es un jugador", () => {
  const tr = new PlayerTracker(calib);
  for (let k = 0; k < 15; k++) tr.push(scene(null), k * 100);
  for (let k = 0; k < 20; k++) tr.push(scene(-6, 5 + k * 0.1), 1500 + k * 100);
  assert.strictEqual(tr.stats().near.seen, 0);
});
t("una sombra que se mueve no es un jugador", () => {
  const tr = new PlayerTracker(calib);
  const shade = k => { const im = scene(null), d = im.data;
    for (let y = 250; y < 330; y++) for (let x = 200 + k * 4; x < 260 + k * 4; x++) { const i = (y * w + x) * 4; d[i] = 190 * 0.6; d[i + 1] = 95 * 0.6; d[i + 2] = 60 * 0.6; }
    return im; };
  for (let k = 0; k < 15; k++) tr.push(scene(null), k * 100);
  for (let k = 0; k < 30; k++) tr.push(shade(k), 1500 + k * 100);
  assert.strictEqual(tr.stats().near.seen, 0);
});
t("los metros se apuntan a cada jugador aunque cambien de lado", () => {
  const tr = new PlayerTracker(calib);
  for (let k = 0; k < 15; k++) tr.push(scene(null), k * 100, { near: "a", far: "b" });
  for (let k = 0; k <= 30; k++) tr.push(scene(1.5 + 6 * k / 30, -0.5), 1500 + k * 100, { near: "a", far: "b" });   // «a» corre 6 m
  for (let k = 0; k < 15; k++) tr.push(scene(null), 5000 + k * 100, { near: "b", far: "a" });                       // cambio de lado
  for (let k = 0; k <= 20; k++) tr.push(scene(7.5 - 4 * k / 20, -0.5), 6600 + k * 100, { near: "b", far: "a" });  // ahora «b» corre 4 m cerca
  const pp = tr.perPlayer();
  assert.ok(Math.abs(pp.a.dist - 6) < 1.5, `a: ${pp.a.dist} m`); assert.ok(Math.abs(pp.b.dist - 4) < 1.2, `b: ${pp.b.dist} m`);
  assert.ok(pp.a.heat.reduce((x, y) => x + y, 0) > 0 && pp.b.heat.reduce((x, y) => x + y, 0) > 0);
  const m = require("../ai-players.js").merge(pp, { a: { dist: 10, vmax: 9, heat: [] } });
  assert.strictEqual(m.a.dist, +(pp.a.dist + 10).toFixed(1)); assert.strictEqual(m.a.vmax, 9);
});
console.log(`${n} pruebas de jugadores superadas`);
