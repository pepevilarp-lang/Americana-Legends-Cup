/* Marcador compartido y estadísticas (lógica pura): node tests/tlc-score.test.js */
const R = require("../ai-rules.js"), SC = require("../tlc-score.js"), ST = require("../tlc-stats.js");
const assert = require("assert");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("✓", name); };
const play = (ai, seq) => seq.split("").reduce((x, c) => SC.step(x, c === "f" ? { k: "fault" } : { k: "pt", w: c }, "pepe"), ai);
const start = () => SC.step({}, { k: "init", st: R.create({ first: "a", near: "a" }) });

t("init deja el marcador a cero y rev 1", () => { const ai = start(); assert.strictEqual(ai.rev, 1); assert.strictEqual(ai.st.n, 0); assert.deepStrictEqual(ai.pts, []); });
t("cada punto sube rev y apunta el historial", () => {
  const ai = play(start(), "aab"); assert.strictEqual(ai.rev, 4); assert.deepStrictEqual(ai.pts, ["a0a", "a0a", "b0a"]);
});
t("deshacer vuelve exactamente al estado anterior y recorta el historial", () => {
  const a2 = play(start(), "ab"), a3 = play(a2, "a"), u = SC.step(a3, { k: "undo" });
  assert.deepStrictEqual(u.st, a2.st); assert.deepStrictEqual(u.pts, a2.pts); assert.strictEqual(u.rev, a3.rev + 1);
});
t("deshacer sin historial no hace nada", () => { assert.strictEqual(SC.step(start(), { k: "undo" }), null); });
t("el cambio de lado se marca en el punto que cierra el primer juego", () => {
  const ai = play(start(), "aaaa"); assert.strictEqual(ai.cho, 4); assert.strictEqual(ai.st.near, "b");
  const u = SC.step(ai, { k: "undo" }); assert.strictEqual(u.cho, null);
});
t("una falta de primer saque no es un punto", () => { const ai = play(start(), "f"); assert.strictEqual(ai.st.n, 0); assert.deepStrictEqual(ai.pts, []); assert.strictEqual(ai.st.serveN, 2); });
t("doble falta: punto para el que resta", () => { const ai = play(start(), "ff"); assert.deepStrictEqual(ai.pts, ["b0a"]); });
t("el registro guarda quién apuntó y se limita", () => {
  let ai = start(); for (let k = 0; k < 320; k++) ai = SC.step(ai, { k: "log", entry: { t: k } }, "eduardo");
  assert.strictEqual(ai.log.length, 300); assert.strictEqual(ai.log[0].by, "eduardo");
});
t("partido acabado: no admite más puntos", () => {
  let ai = start(); ai = play(ai, "a".repeat(48)); assert.ok(ai.st.done); assert.strictEqual(SC.step(ai, { k: "pt", w: "b" }), null);
});
t("ace: cuenta en las estadísticas", () => { const ai = SC.step(start(), { k: "pt", w: "a", how: "ace", ace: true }); assert.strictEqual(ai.st.stats.a.aces, 1); assert.strictEqual(ai.st.last.how, "ace"); });
t("estadísticas: bolas de break ganadas y salvadas", () => {
  const ai = play(start(), "bbbaaaaa");      // 0-40 con saque de a, salva 3 bolas de break y gana el juego
  const p = ST.pressure(ai); assert.strictEqual(p.a.bpFaced, 3); assert.strictEqual(p.a.bpSaved, 3); assert.strictEqual(p.b.bpHad, 3); assert.strictEqual(p.b.bpWon, 0);
});
t("estadísticas: puntos por set", () => {
  const ai = play(start(), "a".repeat(24) + "bb"); const s = ST.perSet(ai);
  assert.deepStrictEqual(s, [{ set: 0, a: 24, b: 0 }, { set: 1, a: 0, b: 2 }]);
});
// ---- dos móviles a la vez: nada se cuenta dos veces ----
const fp = SC.fp, init = start;
t("si los dos jugadores apuntan el mismo punto, solo cuenta una vez", () => {
  const ai0 = init(), ai1 = SC.step(ai0, { k: "pt", w: "a", base: fp(ai0.st) });   // los dos veían 0-0
  const r = SC.step(ai1, { k: "pt", w: "a", base: fp(ai0.st) });
  assert.strictEqual(r.stale, true); assert.strictEqual(r.ai.st.n, 1);
});
t("si uno apunta Pepe y el otro Eduardo a la vez, vale el primero y el segundo se entera", () => {
  const ai0 = init(), ai1 = SC.step(ai0, { k: "pt", w: "a", base: fp(ai0.st) });
  const r = SC.step(ai1, { k: "pt", w: "b", base: fp(ai0.st) });
  assert.strictEqual(r.stale, true); assert.strictEqual(R.label(r.ai.st).a, "15");
});
t("dos «Deshacer» a la vez solo deshacen un punto", () => {
  let ai = init(); for (const w of "aab") ai = SC.step(ai, { k: "pt", w, base: fp(ai.st) });
  const b = fp(ai.st), u1 = SC.step(ai, { k: "undo", base: b });
  assert.strictEqual(u1.st.n, 2);
  assert.strictEqual(SC.step(u1, { k: "undo", base: b }).stale, true);
});
t("doble falta desde un móvil: dos faltas seguidas, cada una con su marcador", () => {
  let ai = init(); const n0 = ai.st.n;
  ai = SC.step(ai, { k: "fault", base: fp(ai.st) }); ai = SC.step(ai, { k: "fault", base: fp(ai.st) });
  assert.strictEqual(ai.st.n, n0 + 1); assert.strictEqual(ai.st.last.df, true);
});
t("sin huella (versiones antiguas de la app) se aplica como antes", () => {
  const ai = SC.step(init(), { k: "pt", w: "b" }); assert.strictEqual(ai.st.n, 1);
});
t("corregir el marcador se guarda, se puede deshacer y deja fuera órdenes viejas de otro móvil", () => {
  let ai = play(start(), "aab"); const viejo = fp(ai.st);
  const e = SC.step(ai, { k: "edit", base: viejo, to: { sets: [], cur: { a: 2, b: 1 }, game: { a: 1, b: 0 }, server: "b", near: "a" } });
  assert.strictEqual(e.st.cur.a, 2); assert.strictEqual(e.st.n, ai.st.n);
  assert.strictEqual(SC.step(e, { k: "pt", w: "a", base: viejo }).stale, true);    // alguien apuntaba con el marcador de antes
  assert.deepStrictEqual(SC.step(e, { k: "undo" }).st, ai.st);
  assert.strictEqual(SC.step(ai, { k: "edit", to: { sets: [], cur: { a: 6, b: 1 }, game: { a: 0, b: 0 }, server: "a", near: "a" } }), null);   // imposible: no se guarda
});
t("regla de oro: nada del marcador ni de la IA cambia un resultado guardado", () => {
  const done = { status: "done", sets: [{ a: 6, b: 4 }, { a: 6, b: 3 }], ai: { st: { n: 3 } } };
  assert.strictEqual(SC.keepsResult(done, { ...done, status: "live", sets: [] }), false);           // volver a «en directo»
  assert.strictEqual(SC.keepsResult(done, { ...done, sets: [{ a: 6, b: 4 }] }), false);              // tocar los sets
  assert.strictEqual(SC.keepsResult({ status: "wo", sets: [] }, { status: "live", sets: [] }), false);
  assert.strictEqual(SC.keepsResult(done, { ...done, ref: { id: "marc" }, live: { on: false } }), true);   // árbitro o directo: sí
  assert.strictEqual(SC.keepsResult({ status: "live", sets: [] }, { status: "live", sets: [{ a: 1, b: 0 }] }), true);   // en juego: normal
});
console.log(n + " pruebas del marcador compartido superadas");
