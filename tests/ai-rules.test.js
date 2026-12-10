/* Pruebas del motor de reglas de tenis: node tests/ai-rules.test.js */
const R = require("../ai-rules.js");
const assert = require("assert");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("✓", name); };
const pts = (st, seq) => seq.split("").reduce((s, c) => R.point(s, c), st);
const game = (st, w) => pts(st, w.repeat(4));
const games = (st, seq) => seq.split("").reduce((s, w) => game(s, w), st);

t("15-30-40 y juego", () => {
  let s = R.create({ first: "a", near: "a" });
  s = pts(s, "a"); assert.deepStrictEqual([R.label(s).a, R.label(s).b], ["15", "0"]);
  s = pts(s, "ab"); assert.deepStrictEqual([R.label(s).a, R.label(s).b], ["30", "15"]);
  s = pts(s, "aa"); assert.deepStrictEqual(s.cur, { a: 1, b: 0 }); assert.strictEqual(s.server, "b");
});
t("iguales y ventaja", () => {
  let s = pts(R.create({ first: "a", near: "a" }), "aaabbb");
  assert.strictEqual(R.label(s).txt, "Iguales");
  s = pts(s, "a"); assert.deepStrictEqual([R.label(s).a, R.label(s).b], ["AD", "40"]);
  s = pts(s, "b"); assert.strictEqual(R.label(s).txt, "Iguales");
  s = pts(s, "bb"); assert.deepStrictEqual(s.cur, { a: 0, b: 1 });
});
t("punto de oro (si se activa)", () => {
  let s = pts(R.create({ first: "a", near: "a", golden: true }), "aaabbb");
  s = pts(s, "b"); assert.deepStrictEqual(s.cur, { a: 0, b: 1 });
});
t("segundo saque y doble falta", () => {
  let s = R.create({ first: "a", near: "a" });
  s = R.fault(s); assert.strictEqual(s.serveN, 2); assert.deepStrictEqual(s.game, { a: 0, b: 0 });
  s = R.fault(s); assert.deepStrictEqual(s.game, { a: 0, b: 1 }); assert.strictEqual(s.serveN, 1);
  assert.strictEqual(s.stats.a.df, 1); assert.strictEqual(s.last.how, "doble falta");
});
t("let: se repite y mantiene el número de saque", () => {
  let s = R.fault(R.create({ first: "a", near: "a" }));
  s = R.letServe(s); assert.strictEqual(s.serveN, 2); assert.deepStrictEqual(s.game, { a: 0, b: 0 });
});
t("cambio de lado en juegos impares", () => {
  let s = R.create({ first: "a", near: "a" });
  s = games(s, "a"); assert.strictEqual(s.near, "b");      // 1-0: cambio
  s = games(s, "b"); assert.strictEqual(s.near, "b");      // 1-1: no
  s = games(s, "a"); assert.strictEqual(s.near, "a");      // 2-1: cambio
});
t("set 6-4 y el saque sigue rotando", () => {
  let s = games(R.create({ first: "a", near: "a" }), "ababababaa");
  assert.deepStrictEqual(s.sets, [{ a: 6, b: 4 }]); assert.deepStrictEqual(s.cur, { a: 0, b: 0 });
  assert.strictEqual(s.server, "a");                       // 10 juegos: vuelve a sacar a
});
t("tie-break: saque 1-2-2 y set 7-6", () => {
  let s = games(R.create({ first: "a", near: "a" }), "abababababab");
  assert.strictEqual(s.mode, "tb"); assert.strictEqual(R.server(s), "a");
  s = pts(s, "a"); assert.strictEqual(R.server(s), "b");
  s = pts(s, "a"); assert.strictEqual(R.server(s), "b");
  s = pts(s, "a"); assert.strictEqual(R.server(s), "a");
  s = pts(s, "aaaa"); assert.deepStrictEqual(s.sets[0], { a: 7, b: 6, tb: { a: 7, b: 0 } });
  assert.strictEqual(s.server, "b");                       // el set siguiente lo empieza quien restó primero en el TB
});
t("tie-break 7-5 no vale, hay que ganar de 2", () => {
  let s = games(R.create({ first: "a", near: "a" }), "abababababab");
  s = pts(s, "aaaaaabbbbbb"); assert.strictEqual(s.mode, "tb");
  s = pts(s, "a"); assert.strictEqual(s.mode, "tb");
  s = pts(s, "a"); assert.strictEqual(s.sets[0].tb.a, 8);
});
t("1-1 en sets → super tie-break a 10 y fin", () => {
  let s = games(R.create({ first: "a", near: "a" }), "aaaaaa");
  s = games(s, "bbbbbb"); assert.strictEqual(s.mode, "stb");
  s = pts(s, "aaaaaaaaabbbbbbbbb"); assert.strictEqual(s.mode, "stb");   // 9-9
  s = pts(s, "aa"); assert.ok(s.done); assert.strictEqual(s.winner, "a");
  assert.deepStrictEqual(s.sets[2], { a: 11, b: 9, st: true });
});
t("2-0 termina el partido", () => {
  let s = games(R.create({ first: "b", near: "a" }), "bbbbbbbbbbbb");
  assert.ok(s.done); assert.strictEqual(s.winner, "b"); assert.deepStrictEqual(R.toSets(s), [{ a: 0, b: 6 }, { a: 0, b: 6 }]);
});
t("toSets en juego y en tie-break", () => {
  let s = games(R.create({ first: "a", near: "a" }), "aab");
  assert.deepStrictEqual(R.toSets(s), [{ a: 2, b: 1 }]);
  s = games(R.create({ first: "a", near: "a" }), "abababababab"); s = pts(s, "ab");
  assert.deepStrictEqual(R.toSets(s), [{ a: 6, b: 6, tb: { a: 1, b: 1 } }]);
});
t("estadísticas de saque", () => {
  let s = R.create({ first: "a", near: "a" });
  s = R.point(s, "a", { ace: true });       // 1º saque dentro, ace
  s = R.fault(s); s = R.point(s, "b");      // 2º saque, gana el resto
  const S = R.summary(s).a;
  assert.strictEqual(S.primerosDentro, 50); assert.strictEqual(S.aces, 1); assert.strictEqual(S.ganadosSegundo, 0);
  assert.strictEqual(R.summary(s).b.ganadosAlResto, 1);
});
t("presión: bola de set y de partido", () => {
  let s = games(R.create({ first: "a", near: "a" }), "aaaaa"); s = pts(s, "aaa");
  assert.deepStrictEqual(R.pressure(s), { w: "a", kind: "set" });
  s = games(R.create({ first: "a", near: "a" }), "aaaaaaaaaaa"); s = pts(s, s.server === "a" ? "aaa" : "aaa");
  assert.strictEqual(R.pressure(s).kind, "partido");
});
t("no admite datos sin saque inicial", () => { assert.throws(() => R.create({})); });
t("tie-break: cambio de lado cada 6 puntos y al acabar el set (13 juegos)", () => {
  let s = games(R.create({ first: "a", near: "a" }), "abababababab");     // 6-6: 12 juegos, mismo lado que al empezar
  const n0 = s.near;
  s = pts(s, "abab"); assert.strictEqual(s.near, n0);
  s = pts(s, "ab"); assert.strictEqual(s.near, R.O(n0));                  // 6 puntos
  s = pts(s, "aaaaa"); assert.strictEqual(s.sets.length, 1);              // 8-3 → set; 13 juegos: cambio
  assert.strictEqual(s.near, n0);
});
t("7-5: con 5-5 hay que llegar a 7", () => {
  let s = games(R.create({ first: "a", near: "a" }), "ababababab");
  s = games(s, "a"); assert.strictEqual(s.sets.length, 0);
  s = games(s, "a"); assert.deepStrictEqual(s.sets[0], { a: 7, b: 5 });
});
t("super tie-break: saque 1-2-2 y cambio cada 6 puntos", () => {
  let s = games(R.create({ first: "a", near: "a" }), "aaaaaa"); s = games(s, "bbbbbb");
  const f = R.server(s), n0 = s.near;
  s = pts(s, "a"); assert.strictEqual(R.server(s), R.O(f));
  s = pts(s, "aaaaa"); assert.strictEqual(s.near, R.O(n0));
});
t("bola de break para el que resta", () => {
  let s = pts(R.create({ first: "a", near: "a" }), "bbb");
  assert.deepStrictEqual(R.pressure(s), { w: "b", kind: "break" });
});
t("ace cuenta para el que saca", () => {
  const s = R.point(R.create({ first: "b", near: "a" }), "b", { ace: true });
  assert.strictEqual(s.stats.b.aces, 1); assert.strictEqual(s.stats.b.srvWon, 1);
});
// ---- corregir el marcador a mano ----
t("corregir: juegos, puntos, quién saca y lado de la cámara", () => {
  const st = R.edit(R.create({ first: "a", near: "a" }), { sets: [{ a: 6, b: 3 }], cur: { a: 2, b: 4 }, game: { a: 3, b: 2 }, server: "b", near: "b" });
  assert.deepStrictEqual(R.toSets(st).map(x => [x.a, x.b]), [[6, 3], [2, 4]]);
  const L = R.label(st); assert.strictEqual(L.a, "40"); assert.strictEqual(L.b, "30");
  assert.strictEqual(R.server(st), "b"); assert.strictEqual(st.near, "b"); assert.strictEqual(st.mode, "game");
  const n = R.point(st, "a"); assert.strictEqual(n.cur.a, 3);                         // y se sigue jugando normal
});
t("corregir: 6-6 pasa a tie-break y saca quien se indica", () => {
  const st = R.edit(R.create({ first: "a", near: "a" }), { sets: [], cur: { a: 6, b: 6 }, game: { a: 2, b: 1 }, server: "a", near: "a" });
  assert.strictEqual(st.mode, "tb"); assert.strictEqual(R.server(st), "a");
});
t("corregir: con un set cada uno es super tie-break", () => {
  const st = R.edit(R.create({ first: "a", near: "a" }), { sets: [{ a: 6, b: 4 }, { a: 5, b: 7 }], cur: { a: 0, b: 0 }, game: { a: 4, b: 2 }, server: "b", near: "a" });
  assert.strictEqual(st.mode, "stb"); assert.strictEqual(R.server(st), "b"); assert.strictEqual(st.game.a, 4);
});
t("corregir: marcadores imposibles dan un mensaje claro", () => {
  const c = R.create({ first: "a", near: "a" }), e = to => { try { R.edit(c, to); return ""; } catch (x) { return x.message; } };
  const base = { sets: [], cur: { a: 0, b: 0 }, game: { a: 0, b: 0 }, server: "a", near: "a" };
  assert.ok(e({ ...base, sets: [{ a: 6, b: 5 }] }).includes("no es posible"));
  assert.ok(e({ ...base, cur: { a: 6, b: 2 } }).includes("habría acabado"));
  assert.ok(e({ ...base, game: { a: 4, b: 1 } }).includes("ventaja"));
  assert.ok(e({ ...base, sets: [{ a: 6, b: 1 }, { a: 6, b: 2 }] }).includes("terminado"));
  assert.strictEqual(e(base), "");
});
t("corregir conserva las estadísticas y cuenta como cambio (para no pisar a otro móvil)", () => {
  let st = R.create({ first: "a", near: "a" }); st = R.point(st, "a"); st = R.point(st, "a");
  const e = R.edit(st, { sets: [], cur: { a: 1, b: 0 }, game: { a: 0, b: 0 }, server: "b", near: "b" });
  assert.strictEqual(e.stats.a.pts, 2); assert.strictEqual(e.n, 2); assert.strictEqual(e.e, 1);
});
// ---- Lo que diría un juez de silla ----
const NM = x => (x === "a" ? "Pepe" : "Edu");
const juego = (st, w) => { for (let i = 0; i < 4; i++) st = R.point(st, w); return st; };
t("juez: canta primero al que saca, iguales y ventaja con nombre", () => {
  let st = R.create({ first: "b", near: "a" });
  st = R.point(st, "a"); assert.deepStrictEqual(R.call(st, NM), { score: "0-15", txt: "" });          // saca Edu
  st = R.point(st, "b"); assert.strictEqual(R.call(st, NM).txt, "Quince iguales");
  for (const w of ["a", "b", "a", "b"]) st = R.point(st, w);
  assert.deepStrictEqual(R.call(st, NM), { score: "40-40", txt: "Iguales" });
  st = R.point(st, "a"); assert.deepStrictEqual(R.call(st, NM), { score: "40-AD", txt: "Ventaja Pepe" });
});
t("juez: lado del saque (iguales por la derecha, ventaja por la izquierda) y segundo saque", () => {
  let st = R.create({ first: "a", near: "a" });
  assert.deepStrictEqual(R.serveInfo(st), { srv: "a", n: 1, side: "derecha" });
  st = R.fault(st); assert.strictEqual(R.serveInfo(st).n, 2);
  st = R.point(st, "a"); assert.strictEqual(R.serveInfo(st).side, "izquierda"); assert.strictEqual(R.serveInfo(st).n, 1);
  for (const w of ["b", "a", "b", "a", "b"]) st = R.point(st, w);   // 40-40 (vuelve a iguales)
  assert.strictEqual(R.serveInfo(st).side, "derecha");
  st = R.point(st, "a"); assert.strictEqual(R.serveInfo(st).side, "izquierda");                      // ventaja
});
t("juez: juego, rotura y cambio de lado en juegos impares", () => {
  let st = R.create({ first: "a", near: "a" }), b = st;
  st = juego(st, "b"); let ev = R.events(b, st, NM);
  assert.ok(ev.some(e => e.k === "game" && e.brk && /Juego Edu · rotura · 1-0 Edu/.test(e.txt)), JSON.stringify(ev));
  assert.ok(ev.some(e => e.k === "cho"), "cambio de lado tras el primer juego");
  b = st; st = juego(st, "b"); ev = R.events(b, st, NM);                 // ahora saca Edu y gana: no es rotura, no hay cambio
  assert.ok(ev.some(e => e.k === "game" && !e.brk)); assert.ok(!ev.some(e => e.k === "cho"));
});
t("juez: tie-break explicado, quién saca y cuántos puntos le quedan", () => {
  let st = R.create({ first: "a", near: "a" }), b;
  for (let g = 0; g < 6; g++) { st = juego(st, R.server(st)); st = juego(st, R.server(st)); }   // 6-6 sin roturas
  b = st; assert.strictEqual(st.mode, "tb");
  const s0 = R.serveInfo(st); assert.strictEqual(s0.left, 1); assert.strictEqual(s0.side, "derecha");
  st = R.point(st, "a"); const s1 = R.serveInfo(st); assert.notStrictEqual(s1.srv, s0.srv); assert.strictEqual(s1.left, 2); assert.strictEqual(s1.side, "izquierda");
  st = R.point(st, "a"); assert.strictEqual(R.serveInfo(st).left, 1);
  const st6 = R.create({ first: "a", near: "a" }); let x = st6; for (let g = 0; g < 6; g++) { const pb = x; x = juego(x, R.server(x)); const pb2 = x; x = juego(x, R.server(x)); if (x.mode === "tb") assert.ok(R.events(pb2, x, NM).some(e => e.k === "tb" && /tie-break a 7/.test(e.txt))); }
  assert.deepStrictEqual(R.call(R.point(R.point(x, "b"), "b"), NM).score, "2-0");
});
t("juez: set, super tie-break y partido", () => {
  let st = R.create({ first: "a", near: "a" }), b;
  for (let g = 0; g < 6; g++) st = juego(st, "a");
  assert.ok(R.events((() => { let y = R.create({ first: "a", near: "a" }); for (let g = 0; g < 5; g++) y = juego(y, "a"); return y; })(), st, NM).some(e => e.k === "set" && /Set para Pepe · 6-0/.test(e.txt)));
  b = st; for (let g = 0; g < 6; g++) { const pb = st; st = juego(st, "b"); if (g === 5) b = pb; }
  assert.strictEqual(st.mode, "stb"); assert.ok(R.events(b, st, NM).some(e => e.k === "stb" && /super tie-break a 10/.test(e.txt)));
  for (let i = 0; i < 9; i++) st = R.point(st, "a");
  b = st; st = R.point(st, "a");
  const ev = R.events(b, st, NM); assert.ok(ev.some(e => e.k === "match" && /partido: Pepe/.test(e.txt)), JSON.stringify(ev));
  assert.strictEqual(R.serveInfo(st), null);
});
console.log(n + " pruebas del motor de reglas superadas");
