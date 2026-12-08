/* Pruebas de lo que se oye en la pista: node tests/ai-audio.test.js */
const R = require("../ai-rules.js"), A = require("../ai-audio.js");
const assert = require("assert");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("✓", name); };
const pts = (st, seq) => seq.split("").reduce((s, c) => R.point(s, c), st);
const games = (st, seq) => seq.split("").reduce((s, w) => pts(s, w.repeat(4)), st);
const S = () => R.create({ first: "a", near: "a" });                 // saca «a»
const who = (st, text) => A.whoByCall(st, A.parse(text));

// ---- golpes por sonido ----
t("encuentra cada golpe y nada más (ruido de fondo + 5 impactos)", () => {
  const sr = 22050, x = new Float32Array(sr * 6); let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  for (let i = 0; i < x.length; i++) x[i] = rnd() * 0.02 + 0.05 * Math.sin(i * 0.02);   // viento y voces graves
  const at = [0.8, 1.9, 3.1, 4.0, 5.2];
  for (const s of at) for (let i = 0; i < sr * 0.02; i++) x[Math.round(s * sr) + i] += Math.sin(i * 2 * Math.PI * 3000 / sr) * Math.exp(-i / (sr * 0.004)) * 0.6;
  const det = new A.HitDetector(sr), h = []; for (let k = 0; k < x.length; k += 4096) h.push(...det.push(x.subarray(k, k + 4096)));
  assert.strictEqual(h.length, at.length, JSON.stringify(h));
  h.forEach((o, k) => assert.ok(Math.abs(o.t - at[k]) < 0.05, `${o.t} vs ${at[k]}`));
});

// ---- lo que se canta ----
t("entiende las formas de cantar", () => {
  assert.deepStrictEqual(A.parse("quince nada").pair, [15, 0]);
  assert.deepStrictEqual(A.parse("Treinta iguales").pair, [30, 30]);
  assert.strictEqual(A.parse("iguales").deuce, true);
  assert.strictEqual(A.parse("ventaja al saque").adv, "srv");
  assert.strictEqual(A.parse("ventaja marcos", { b: ["marcos"] }).adv, "b");
  assert.strictEqual(A.parse("juego").game, true);
  assert.strictEqual(A.parse("¡fuera!").out, true);
  assert.strictEqual(A.parse("doble falta").double, true);
  assert.strictEqual(A.parse("segunda").second, true);
});
t("en catalán también", () => {
  assert.deepStrictEqual(A.parse("quinze zero").pair, [15, 0]);
  assert.deepStrictEqual(A.parse("trenta quinze").pair, [30, 15]);
  assert.deepStrictEqual(A.parse("quinze tots").pair, [15, 15]);
  assert.strictEqual(A.parse("iguals").deuce, true);
  assert.strictEqual(A.parse("avantatge al servei").adv, "srv");
  assert.strictEqual(A.parse("joc").game, true);
  assert.strictEqual(A.parse("fora").out, true);
  assert.strictEqual(A.parse("segona").second, true);
  assert.deepStrictEqual(A.parse("set cinc").pair, [7, 5]);              // tie-break: «set» es 7
  assert.strictEqual(who(S(), "zero quinze"), "b");
  assert.strictEqual(who(pts(S(), "aabbb"), "joc"), "b");
});
t("el marcador cantado dice quién ganó (el que saca se canta primero)", () => {
  assert.strictEqual(who(S(), "quince nada"), "a");
  assert.strictEqual(who(S(), "nada quince"), "b");
  assert.strictEqual(who(pts(S(), "a"), "quince iguales"), "b");
  assert.strictEqual(who(pts(S(), "a"), "treinta nada"), "a");
});
t("si lo cantan al revés, vale mientras no haya duda", () => {
  assert.strictEqual(who(pts(S(), "aa"), "quince treinta"), "b");     // 30-0 → el resto gana: 30-15, cantado al revés
});
t("iguales, ventaja y juego", () => {
  const s3040 = pts(S(), "aabbb");                                        // 30-40
  assert.strictEqual(who(s3040, "iguales"), "a");
  assert.strictEqual(who(s3040, "juego"), "b");
  const deuce = pts(S(), "aaabbb");
  assert.strictEqual(who(deuce, "ventaja"), null);                        // los dos tendrían ventaja: no se sabe
  assert.strictEqual(who(deuce, "ventaja al saque"), "a");
  assert.strictEqual(who(deuce, "ventaja al resto"), "b");
  assert.strictEqual(who(pts(deuce, "a"), "iguales"), "b");
});
t("tie-break: con números", () => {
  const tb = games(S(), "abababababab"); assert.strictEqual(tb.mode, "tb");
  const srv = R.server(tb);
  assert.strictEqual(who(tb, "uno cero"), R.O(srv));                      // canta primero el que saca ahora: tras el 1.er punto, el otro
  assert.strictEqual(A.combine({}, [A.parse("uno cero")], { before: tb }).conf, "media");   // en el tie-break el orden es dudoso: se confirma
});
t("lo que no cuadra con el marcador no decide", () => {
  assert.strictEqual(who(S(), "cuarenta treinta"), null);
  assert.strictEqual(who(S(), "fuera"), null);
});

t("repetir el marcador que ya hay no es un punto nuevo", () => {
  const s = pts(S(), "a");                                                // 15-0
  assert.strictEqual(A.sameAsNow(s, A.parse("quince nada")), true);
  assert.strictEqual(A.whoByCall(s, A.parse("quince nada")), null);
  assert.strictEqual(A.sameAsNow(s, A.parse("treinta nada")), false);
});

// ---- juntar cámara y oído ----
const ctx = (before, extra) => Object.assign({ before }, extra);
t("lo cantado decide si la cámara no sabe", () => {
  const r = A.combine({ w: null, conf: "baja" }, [A.parse("nada quince")], ctx(S()));
  assert.strictEqual(r.w, "b"); assert.strictEqual(r.conf, "alta");
});
t("si lo cantado y la cámara no coinciden, pregunta", () => {
  const r = A.combine({ w: "a", conf: "media" }, [A.parse("nada quince")], ctx(S()));
  assert.strictEqual(r.w, "b"); assert.strictEqual(r.conf, "media");
});
t("si los dos reconocedores dicen ganadores distintos, no decide por la voz", () => {
  const r = A.combine({ w: null, conf: "baja" }, [A.parse("quince nada"), A.parse("zero quinze")], ctx(S()));
  assert.strictEqual(r.conf, "baja");
  const same = A.combine({}, [A.parse("quince nada"), A.parse("quinze zero")], ctx(S()));   // los dos dicen lo mismo
  assert.strictEqual(same.w, "a"); assert.strictEqual(same.conf, "alta");
});
t("lo dudoso de un reconocedor no estropea lo seguro del otro", () => {
  const dud = A.parse("nada quince"); dud.sure = false;
  const r = A.combine({}, [A.parse("quince nada"), dud], ctx(S()));
  assert.strictEqual(r.w, "a"); assert.strictEqual(r.conf, "alta");
  assert.strictEqual(A.parse("Quinze Zero").text, "quinze zero");          // se muestra tal cual se dijo
});
t("lo mal oído del otro idioma (palabras sueltas) no decide nada", () => {
  for (const x of ["dues", "zero", "a onze", "trenta a", "quinze al dos", "treinta"]) assert.strictEqual(A.combine({}, [A.parse(x)], ctx(S())).w, null, x);
});
t("palabras dudosas (poca confianza del reconocedor) piden confirmar", () => {
  const c = A.parse("quince nada"); c.sure = false;
  assert.strictEqual(A.combine({}, [c], ctx(S())).conf, "media");
});
t("segundo saque: dicen «segunda» o vuelve a sacar desde el mismo lado → el primero fue falta", () => {
  assert.strictEqual(A.combine({}, [A.parse("segunda")], ctx(S())).kind, "falta");
  const both = A.combine({}, [A.parse("segunda")], ctx(S(), { sameHalf: true }));
  assert.strictEqual(both.kind, "falta"); assert.strictEqual(both.conf, "alta");
  const side = A.combine({}, [], ctx(S(), { sameHalf: true }));
  assert.strictEqual(side.kind, "falta"); assert.strictEqual(side.conf, "media");
  assert.notStrictEqual(A.combine({}, [A.parse("segunda")], ctx(R.fault(S()))).kind, "falta");   // ya era el segundo
});
t("«fuera» tras el último golpe: gana el otro", () => {
  const r = A.combine({ w: null, conf: "baja" }, [A.parse("fuera")], ctx(S(), { hitter: "a" }));
  assert.strictEqual(r.w, "b"); assert.strictEqual(r.conf, "media");
  assert.strictEqual(A.combine({ w: "b", conf: "media" }, [A.parse("out")], ctx(S(), { hitter: "a" })).conf, "alta");
});
t("doble falta solo en el segundo saque", () => {
  assert.strictEqual(A.combine({}, [A.parse("doble falta")], ctx(R.fault(S()))).conf, "alta");
});
t("el vocabulario de cada reconocedor incluye todo lo que se entiende", () => {
  for (const w of ["quince", "treinta", "cuarenta", "iguales", "ventaja", "juego", "fuera", "falta", "segunda", "doble", "let"]) assert.ok(A.grammar("es").includes(w), w);
  for (const w of ["quinze", "trenta", "quaranta", "iguals", "avantatge", "joc", "fora", "falta", "segona", "doble", "let", "zero", "res"]) assert.ok(A.grammar("ca").includes(w), w);
  assert.ok(A.grammar("es", ["marcos"]).includes("marcos"));
});
console.log(n + " pruebas de audio superadas");
