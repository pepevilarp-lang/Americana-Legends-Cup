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
console.log(n + " pruebas del marcador compartido superadas");
