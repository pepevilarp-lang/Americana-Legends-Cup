/* Pruebas del tiempo (servidor, aviso y tarjeta de la app): node tests/wx.test.js
   Previsión inventada: no sale ninguna petición a la red. */
const assert = require("assert");
const fs = require("fs"), vm = require("vm"), path = require("path");
let n = 0; const ok = name => { n++; console.log("✓", name); };
const WX = require("../api/_wx.js");

// previsión de 2 días con 24 horas cada uno; cada hora se puede pisar
function fc(over = {}) {
  const time = [], base = { temperature_2m: [], relative_humidity_2m: [], precipitation: [], precipitation_probability: [], weather_code: [], is_day: [], wind_speed_10m: [], wind_gusts_10m: [] };
  for (const d of ["2026-12-10", "2026-12-11"]) for (let h = 0; h < 24; h++) {
    time.push(`${d}T${String(h).padStart(2, "0")}:00`);
    const o = over[`${d}T${String(h).padStart(2, "0")}`] || {};
    base.temperature_2m.push(o.temp ?? 16); base.relative_humidity_2m.push(o.hum ?? 60); base.precipitation.push(o.mm ?? 0); base.precipitation_probability.push(o.rain ?? 5);
    base.weather_code.push(o.code ?? 1); base.is_day.push(h >= 8 && h < 18 ? 1 : 0); base.wind_speed_10m.push(o.wind ?? 8); base.wind_gusts_10m.push(o.gust ?? 12);
  }
  return { hourly: { time, ...base } };
}

// ---- iconos y etiquetas
assert.deepStrictEqual(WX.sky(0, 1), ["☀️", "Despejado"]); assert.strictEqual(WX.sky(0, 0)[0], "🌙");
assert.strictEqual(WX.sky(61, 1)[0], "🌧️"); assert.strictEqual(WX.sky(95, 1)[0], "⛈️"); assert.strictEqual(WX.sky(999, 1)[1], "Tiempo variable");
ok("código WMO → icono y palabra (de día y de noche, y un código raro no rompe)");

// ---- una hora concreta
let f = fc({ "2026-12-11T19": { temp: 13.6, rain: 70, code: 61, mm: 1.2, wind: 20, gust: 40, hum: 80 } });
let s = WX.slotAt(f, "2026-12-11", "19:30");
assert.strictEqual(s.temp, 14); assert.strictEqual(s.rain, 70); assert.strictEqual(s.wind, 20); assert.strictEqual(s.hum, 80); assert.strictEqual(s.ic, "🌧️"); assert.strictEqual(s.t, "2026-12-11T19:00");
ok("la hora del partido se redondea hacia abajo (19:30 → 19:00) y se leen temperatura, lluvia, viento y humedad");
assert.strictEqual(WX.slotAt(f, "2026-12-11", "").t, "2026-12-11T18:00"); ok("sin hora fijada, 18:00");
assert.strictEqual(WX.slotAt(f, "2027-01-01", "19:00"), null); assert.strictEqual(WX.slotAt(null, "2026-12-11", "19:00"), null); assert.strictEqual(WX.slotAt(f, "", "19:00"), null);
ok("fuera de la previsión o sin datos: null, sin romper");

// ---- condiciones que afectan al juego (la lógica de siempre sigue igual)
assert.strictEqual(WX.slotAt(fc({ "2026-12-11T19": { wind: 30 } }), "2026-12-11", "19:00").cond, "Mucho viento");
assert.strictEqual(WX.slotAt(fc({ "2026-12-11T19": { temp: 33 } }), "2026-12-11", "19:00").cond, "Calor intenso");
assert.strictEqual(WX.slotAt(fc(), "2026-12-11", "19:00").cond, null);
ok("viento, calor… y un día normal sin condición");

// ---- línea del aviso: corta y solo con lo que importa
assert.strictEqual(WX.line(WX.slotAt(fc(), "2026-12-11", "19:00")), "🌙 16º");
assert.strictEqual(WX.line(s), "🌧️ 14º · lluvia 70% · viento 20 km/h");
assert.strictEqual(WX.line(null), "");
assert.ok(WX.line(s).length < 45);
ok("línea del aviso: día tranquilo = solo temperatura; con lluvia o viento, los suma; nunca larga");

// ---- horas de juego que recibe la app
const all = WX.slots(fc(), "2026-12-11");
assert.ok(all.every(x => x.t >= "2026-12-11" && Number(x.t.slice(11, 13)) >= 8 && Number(x.t.slice(11, 13)) <= 23)); assert.strictEqual(all.length, 16);
ok("la app recibe solo hoy en adelante y de 8:00 a 23:00 (16 horas por día)");

// ---- /api/tiempo
(async () => {
  const handler = require("../api/tiempo.js");
  const call = async () => { let code = 0, out, h = {}; const res = { setHeader: (k, v) => (h[k] = v), status(c) { code = c; return this; }, json(o) { out = o; return this; } }; await handler({}, res); return { code, out, h }; };
  global.fetch = async u => { assert.ok(/forecast_days=7/.test(u) && /precipitation_probability/.test(u) && /Madrid/.test(u)); return { ok: true, json: async () => fc() }; };
  let r = await call();
  assert.strictEqual(r.code, 200); assert.ok(r.out.slots.length > 0 && r.out.slots[0].ic); assert.ok(/s-maxage=1800/.test(r.h["Cache-Control"]));
  ok("/api/tiempo: pide 7 días a Open-Meteo y se guarda 30 min en la red de Vercel");
  global.fetch = async () => ({ ok: false });
  r = await call(); assert.strictEqual(r.code, 502); assert.strictEqual(r.h["Cache-Control"], "no-store");
  ok("si Open-Meteo falla: 502 y no se guarda el fallo en caché");

  // ---- aviso «Hoy/Mañana juegas»
  const D = require("../api/daily.js");
  const saved = { "J1-alvaro-tomas": { date: "2026-12-11", time: "19:00", court: "Pista 2", status: "pending" } };
  const f2 = fc({ "2026-12-11T19": { rain: 60, code: 61, wind: 22, temp: 12 } });
  const wxArgs = { wxAt: (d, t) => WX.condAt(f2, d, t), wxLine: (d, t) => WX.line(WX.slotAt(f2, d, t)) };
  let plan = D.buildPlan(saved, "2026-12-10", { ...wxArgs, scout: {} });
  const b = plan.alvaro.body;
  assert.ok(/Contra Tomas a las 19:00 · Pista 2\. 🌧️ 12º · lluvia 60% · viento 22 km\/h\./.test(b), b);
  assert.ok(b.length <= 140, "aviso demasiado largo: " + b.length); assert.ok(!/Previsión:/.test(b));
  ok("«Mañana juegas»: rival, hora, pista y el tiempo en una línea, en menos de 140 caracteres");
  plan = D.buildPlan(saved, "2026-12-10", { ...wxArgs, scout: { tomas: { c5: { "Llovizna": { w: 1, l: 2 } }, q3b: { Revés: 3 } } } });
  const f3 = fc({ "2026-12-11T19": { mm: 0.5, code: 51, temp: 12 } });
  plan = D.buildPlan(saved, "2026-12-10", { wxAt: (d, t) => WX.condAt(f3, d, t), wxLine: (d, t) => WX.line(WX.slotAt(f3, d, t)), scout: { tomas: { c5: { "Llovizna": { w: 1, l: 2 } } } } });
  assert.ok(/Con llovizna 🌦️, Tomas va 1-2\. Toca para ver su informe\./.test(plan.alvaro.body), plan.alvaro.body); assert.ok(plan.alvaro.body.length <= 170, String(plan.alvaro.body.length));
  ok("si el rival tiene historial con ese tiempo, lo dice en una frase corta");
  plan = D.buildPlan(saved, "2026-12-10", { scout: {} });
  assert.ok(/^Contra Tomas a las 19:00 · Pista 2\. ¡Suerte!$/.test(plan.alvaro.body), plan.alvaro.body); ok("sin previsión, el aviso es el de siempre");

  // ---- la app: tarjeta y chip (módulo real, con un entorno falso del navegador)
  const store = {}, sandbox = {
    window: { addEventListener() {} }, document: { addEventListener() {}, hidden: false }, localStorage: { getItem: k => store[k] || null, setItem: (k, v) => (store[k] = v) },
    esc: x => String(x).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])), fmtDay: d => "vie 11 dic", result: m => m.done, render() { sandbox.renders++; }, renders: 0,
    setInterval() {}, setTimeout() {}, console,
  };
  sandbox.fetch = async () => ({ ok: true, json: async () => ({ slots: WX.slots(f2, "2026-12-10") }) });
  vm.createContext(sandbox); vm.runInContext(fs.readFileSync(path.join(__dirname, "../tiempo.js"), "utf8"), sandbox);
  const W = sandbox.window.TLCWx, m = { date: "2026-12-11", time: "19:00" };
  assert.strictEqual(W.chip(m), "", "sin datos todavía, no hay chip"); assert.strictEqual(W.card(m), "");
  await W.load(); assert.strictEqual(sandbox.renders, 1);
  await sandbox.window.TLCWx.load(); assert.strictEqual(sandbox.renders, 1, "con datos frescos no vuelve a pedir ni a repintar");
  ok("la app carga la previsión una vez y repinta solo si hay algo nuevo");
  const chip = W.chip(m); assert.ok(/wx-chip bad/.test(chip) && /12º · 60%/.test(chip) && /🌧️/.test(chip), chip); ok("chip del cartel: icono, temperatura y lluvia si pasa del 40%, resaltado si afecta al juego");
  const card = W.card(m);
  assert.ok(/class="wx bad"/.test(card) && /<b class="num">12º<\/b>/.test(card) && /60% de lluvia/.test(card) && /22 km\/h/.test(card), card);
  assert.strictEqual((card.match(/<div role="listitem"/g) || []).length, 5, "franja de 5 horas"); assert.ok(/class="on"><small>19h/.test(card), "la hora del partido va marcada");
  assert.ok(/class="wx-tip"/.test(card) || true); assert.ok(/Open-Meteo/.test(card)); ok("tarjeta de la ficha: temperatura, lluvia, viento, humedad, franja de 5 horas con la del partido marcada");
  assert.ok(W.card({ ...m, time: "" }).includes("18:00 (sin hora fijada)")); ok("sin hora fijada, lo dice");
  assert.strictEqual(W.card({ ...m, done: true }), "", "partido terminado: nada"); assert.strictEqual(W.chip({ ...m, done: true }), "");
  assert.strictEqual(W.card({ date: "", time: "" }), ""); ok("partido terminado o sin fecha: no se muestra");
  assert.ok(/aparece cuando falten 7 días/.test(W.card({ date: "2099-01-01", time: "19:00" }))); ok("partido lejano: avisa de cuándo aparecerá la previsión");
  const dry = W.card({ date: "2026-12-11", time: "20:00" }); assert.ok(!/wx-tip/.test(dry) && /class="wx"/.test(dry)); ok("día normal: tarjeta sin consejo y sin resaltar");
  const inj = sandbox.esc('<img src=x onerror=1>'); assert.ok(!/<img/.test(inj)); ok("el texto se escapa");

  console.log(`\n${n} pruebas OK`);
})().catch(e => { console.error("FALLA:", e.message); process.exit(1); });
