/* =====================================================================
   TLC · Motor de reglas de tenis (determinista, sin IA)
   Lleva el estado de un partido punto a punto con el formato de la liga:
   2 sets a 6 juegos (tie-break a 7 con 6-6) y, si hay 1-1, super tie-break a 10.
   La IA de visión solo PROPONE quién gana cada punto; quien decide el marcador es este motor.
   Funciona en el navegador (window.TLCRules) y en Node (require) para las pruebas.
   ===================================================================== */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.TLCRules = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const O = s => (s === "a" ? "b" : "a");
  const clone = o => JSON.parse(JSON.stringify(o));
  const blankStats = () => ({ pts: 0, srvPts: 0, srvWon: 0, s1: 0, s1In: 0, s1Won: 0, s2: 0, s2Won: 0, df: 0, aces: 0, rcvWon: 0, streak: 0, bestStreak: 0, tbWon: 0 });

  /* opts: { first: "a"|"b" (saca primero), near: "a"|"b" (quién empieza en el lado de la cámara), golden: false (punto de oro en 40-40) } */
  function create(opts = {}) {
    if (!["a", "b"].includes(opts.first) || !["a", "b"].includes(opts.near)) throw new Error("Falta quién saca y quién está en el lado de la cámara");
    return {
      v: 1, golden: !!opts.golden,
      sets: [], cur: { a: 0, b: 0 }, game: { a: 0, b: 0 },
      mode: "game",                 // game · tb · stb
      server: opts.first, tbFirst: null, serveN: 1,
      near: opts.near, done: false, winner: null,
      stats: { a: blankStats(), b: blankStats() }, n: 0, last: null,
    };
  }

  const setsWon = st => st.sets.reduce((w, s) => (w[s.a > s.b ? "a" : "b"]++, w), { a: 0, b: 0 });
  const tbPoints = st => st.game.a + st.game.b;

  // Quién saca en el tie-break: el primero saca 1 punto, luego cambian cada 2
  function tbServer(st) { const k = tbPoints(st); return k === 0 ? st.tbFirst : (Math.floor((k - 1) / 2) % 2 === 0 ? O(st.tbFirst) : st.tbFirst); }

  function closeSet(st, w) {
    const set = { a: st.cur.a, b: st.cur.b };
    if (st.mode === "tb") { set[w] = 7; set.tb = { a: st.game.a, b: st.game.b }; }
    if (st.mode === "stb") { set.a = st.game.a; set.b = st.game.b; set.st = true; }
    const gamesInSet = st.mode === "stb" ? 0 : set.a + set.b;
    st.sets.push(set);
    // cambio de lado al acabar el set si el total de juegos es impar (un set con tie-break, 13, también)
    if (st.mode !== "stb" && gamesInSet % 2 === 1) st.near = O(st.near);
    const ws = setsWon(st);
    if (ws.a === 2 || ws.b === 2) { st.done = true; st.winner = ws.a === 2 ? "a" : "b"; st.mode = "end"; return; }
    // el siguiente set lo empieza quien restaba al principio del tie-break; si no hubo, sigue la rotación normal
    if (st.mode === "tb") st.server = O(st.tbFirst);
    st.cur = { a: 0, b: 0 }; st.game = { a: 0, b: 0 }; st.tbFirst = null;
    if (ws.a === 1 && ws.b === 1) { st.mode = "stb"; st.tbFirst = st.server; }
    else st.mode = "game";
  }

  function winGame(st, w) {
    st.cur[w]++; st.game = { a: 0, b: 0 };
    st.server = O(st.server);                              // cada juego saca el otro
    const hi = Math.max(st.cur.a, st.cur.b), lo = Math.min(st.cur.a, st.cur.b), total = st.cur.a + st.cur.b;
    if ((hi === 6 && hi - lo >= 2) || hi === 7) return closeSet(st, w);
    if (total % 2 === 1) st.near = O(st.near);            // cambio de lado en juegos impares
    if (st.cur.a === 6 && st.cur.b === 6) { st.mode = "tb"; st.tbFirst = st.server; }
  }

  /* Punto para w. meta: { serve: 1|2 (con qué saque se jugó), ace, how } */
  function point(prev, w, meta = {}) {
    if (prev.done) return prev;
    if (!["a", "b"].includes(w)) throw new Error("ganador inválido");
    const st = clone(prev), srv = server(st), rcv = O(srv), S = st.stats;
    const sn = meta.serve || st.serveN;
    // estadísticas de saque y resto
    S[srv].srvPts++; if (sn === 1) { S[srv].s1++; S[srv].s1In++; } else S[srv].s2++;
    if (w === srv) { S[srv].srvWon++; if (sn === 1) S[srv].s1Won++; else S[srv].s2Won++; if (meta.ace) S[srv].aces++; }
    else S[rcv].rcvWon++;
    S[w].pts++; S[w].streak++; S[O(w)].streak = 0; S[w].bestStreak = Math.max(S[w].bestStreak, S[w].streak);
    st.n++; st.last = { w, how: meta.how || "", srv, serve: sn };
    st.serveN = 1;

    if (st.mode === "tb" || st.mode === "stb") {
      st.game[w]++;
      const hi = Math.max(st.game.a, st.game.b), lo = Math.min(st.game.a, st.game.b), target = st.mode === "stb" ? 10 : 7;
      if (hi >= target && hi - lo >= 2) { S[w].tbWon++; closeSet(st, w); return st; }
      if (tbPoints(st) % 6 === 0) st.near = O(st.near);      // en el tie-break se cambia de lado cada 6 puntos
      return st;
    }
    st.game[w]++;
    const a = st.game.a, b = st.game.b;
    if (st.golden && a === 4 && b === 3 || st.golden && b === 4 && a === 3) return (winGame(st, w), st);
    if (st.game[w] >= 4 && st.game[w] - st.game[O(w)] >= 2) winGame(st, w);
    else if (st.game.a === 4 && st.game.b === 4) st.game = { a: 3, b: 3 };   // vuelve a iguales
    return st;
  }

  /* Falta de saque: primer saque → segundo; segundo → doble falta (punto para el que resta) */
  function fault(prev) {
    if (prev.done) return prev;
    const srv = server(prev);
    if (prev.serveN === 1) { const st = clone(prev); st.serveN = 2; st.stats[srv].s1++; st.last = { fault: 1, srv }; return st; }
    const st = clone(prev); st.stats[srv].df++;
    st.stats[srv].s2--;                  // point() contará este segundo saque; aquí no fue «dentro»
    const r = point(st, O(srv), { serve: 2, how: "doble falta" });
    r.stats[srv].s2++; r.last = { w: O(srv), how: "doble falta", srv, serve: 2, df: true };
    return r;
  }
  /* Let: se repite el saque, con el mismo número de saque */
  function letServe(prev) { const st = clone(prev); st.last = { let: true, srv: server(st) }; return st; }

  function server(st) { return st.mode === "tb" || st.mode === "stb" ? tbServer(st) : st.server; }

  const LBL = ["0", "15", "30", "40"];
  /* Etiquetas del juego en curso: ["40","AD"], ["Iguales"], tie-break con números */
  function label(st) {
    if (st.mode === "end") return { a: "", b: "", txt: "Partido terminado" };
    if (st.mode !== "game") return { a: String(st.game.a), b: String(st.game.b), txt: st.mode === "stb" ? "Super tie-break" : "Tie-break" };
    const a = st.game.a, b = st.game.b;
    if (a >= 3 && b >= 3) {
      if (a === b) return { a: "40", b: "40", txt: st.golden ? "Punto de oro" : "Iguales" };
      return a > b ? { a: "AD", b: "40", txt: "Ventaja" } : { a: "40", b: "AD", txt: "Ventaja" };
    }
    return { a: LBL[a], b: LBL[b], txt: "" };
  }
  /* Sets en el formato que ya usa la app en m.sets (incluido el set en juego) */
  function toSets(st) {
    const out = st.sets.map(s => ({ ...s, ...(s.tb ? { tb: { ...s.tb } } : {}) }));
    if (st.mode === "game") out.push({ a: st.cur.a, b: st.cur.b });
    if (st.mode === "tb") out.push({ a: 6, b: 6, tb: { a: st.game.a, b: st.game.b } });
    if (st.mode === "stb") out.push({ a: st.game.a, b: st.game.b, st: true });
    return out;
  }
  /* ¿Es punto de juego/set/partido para alguien? (para avisos en pantalla) */
  function pressure(st) {
    if (st.done) return null;
    for (const w of ["a", "b"]) {
      const t = point(st, w);
      if (t.done) return { w, kind: "partido" };
      if (t.sets.length > st.sets.length) return { w, kind: "set" };
      if (st.mode === "game" && (t.cur.a + t.cur.b) > (st.cur.a + st.cur.b)) return { w, kind: O(w) === server(st) ? "break" : "juego" };
    }
    return null;
  }
  function summary(st) {
    const r = {}; for (const p of ["a", "b"]) {
      const s = st.stats[p];
      r[p] = { puntos: s.pts, primerosDentro: s.s1 ? Math.round(100 * s.s1In / s.s1) : null, ganadosPrimer: s.s1In ? Math.round(100 * s.s1Won / s.s1In) : null,
        ganadosSegundo: s.s2 ? Math.round(100 * s.s2Won / s.s2) : null, doblesFaltas: s.df, aces: s.aces, ganadosAlResto: s.rcvWon, mejorRacha: s.bestStreak };
    }
    return r;
  }
  /* Corregir el marcador a mano (desde el móvil de un jugador): sets ya jugados, juegos del set, puntos del juego,
     quién saca y quién está en el lado de la cámara. Las estadísticas y el número de puntos se conservan.
     to: { sets: [{a,b}], cur: {a,b}, game: {a,b} (0–3 = 0/15/30/40, 4 = ventaja; en tie-break, números), server, near }
     Lanza un Error con un mensaje claro si el marcador no es posible. */
  function edit(prev, to) {
    const st = clone(prev), sets = (to.sets || []).map(x => ({ a: +x.a, b: +x.b }));
    const okSet = x => { const hi = Math.max(x.a, x.b), lo = Math.min(x.a, x.b); return (hi === 6 && lo <= 4) || (hi === 7 && (lo === 5 || lo === 6)); };
    if (sets.length > 2) throw new Error("Como mucho 2 sets acabados");
    for (const x of sets) if (!okSet(x)) throw new Error(`El set ${x.a}-${x.b} no es posible`);
    const won = sets.reduce((w, x) => (w[x.a > x.b ? "a" : "b"]++, w), { a: 0, b: 0 });
    if (won.a === 2 || won.b === 2) throw new Error("Con 2 sets ganados el partido ya ha terminado: usa «Meter resultado final» en la ficha del partido");
    const stb = won.a === 1 && won.b === 1, cur = stb ? { a: 0, b: 0 } : { a: +to.cur.a, b: +to.cur.b }, game = { a: +to.game.a, b: +to.game.b };
    if (!stb) {
      const hi = Math.max(cur.a, cur.b), lo = Math.min(cur.a, cur.b);
      if (hi > 6 || (hi === 6 && lo < 5)) throw new Error(`Con ${cur.a}-${cur.b} el set ya habría acabado`);
    }
    const mode = stb ? "stb" : cur.a === 6 && cur.b === 6 ? "tb" : "game";
    if (mode === "game") {
      if (game.a > 4 || game.b > 4 || game.a < 0 || game.b < 0) throw new Error("Puntos del juego no válidos");
      if ((game.a === 4 && game.b !== 3) || (game.b === 4 && game.a !== 3)) throw new Error("Solo hay ventaja con el otro en 40");
    } else {
      const target = mode === "stb" ? 10 : 7, hi = Math.max(game.a, game.b), lo = Math.min(game.a, game.b);
      if (game.a < 0 || game.b < 0 || (hi >= target && hi - lo >= 2)) throw new Error(`Con ${game.a}-${game.b} el ${mode === "stb" ? "super tie-break" : "tie-break"} ya habría acabado`);
    }
    if (!["a", "b"].includes(to.server) || !["a", "b"].includes(to.near)) throw new Error("Falta quién saca o quién está en el lado de la cámara");
    Object.assign(st, { sets, cur, game, mode, serveN: 1, near: to.near, done: false, winner: null, tbFirst: null, server: to.server, last: { edit: true }, e: (prev.e || 0) + 1 });
    if (mode !== "game") {                                   // en el tie-break, quién empezó a sacar se deduce de quién saca ahora
      st.tbFirst = "a"; if (tbServer(st) !== to.server) st.tbFirst = "b";
    }
    return st;
  }

  return { create, point, fault, letServe, edit, server, label, toSets, pressure, summary, O };
});
