/* =====================================================================
   TLC · Estadísticas del partido (analítica + gráficos)
   Todo sale del marcador compartido (m.ai): son cifras MEDIDAS, no estimadas.
   Lo que la visión aún no mide con fiabilidad (winners, errores, golpes por
   punto, mapas de calor) no se enseña.
   La parte de cálculo funciona también en Node para las pruebas.
   ===================================================================== */
(function (root) {
  "use strict";
  const R = root.TLCRules || (typeof require === "function" ? require("./ai-rules.js") : null);

  // historial punto a punto: "a0b" = gana a, set 0, sacaba b
  const parse = ai => (ai && ai.pts || []).map(s => ({ w: s[0], set: +s.slice(1, -1), srv: s.slice(-1) }));

  /* Rehace el partido con el motor de reglas para saber qué puntos fueron de break, de set o de partido */
  function pressure(ai) {
    const blank = () => ({ bpWon: 0, bpHad: 0, bpSaved: 0, bpFaced: 0, bigWon: 0 }), out = { a: blank(), b: blank(), big: 0 };
    const pts = parse(ai); if (!pts.length) return out;
    let st; try { st = R.create({ first: pts[0].srv, near: "a", golden: !!(ai.st && ai.st.golden) }); } catch (_) { return out; }
    for (const p of pts) {
      const pr = R.pressure(st);
      if (pr) {
        out.big++; out[p.w].bigWon++;
        if (pr.kind === "break") { const rcv = pr.w, srv = R.O(rcv); out[rcv].bpHad++; out[srv].bpFaced++; if (p.w === rcv) out[rcv].bpWon++; else out[srv].bpSaved++; }
      }
      st = R.point(st, p.w);
    }
    return out;
  }
  function perSet(ai) {
    const pts = parse(ai), sets = [...new Set(pts.map(p => p.set))];
    return sets.map(si => { const P = pts.filter(p => p.set === si); return { set: si, a: P.filter(p => p.w === "a").length, b: P.filter(p => p.w === "b").length }; });
  }
  const core = { parse, pressure, perSet };
  if (typeof module === "object" && module.exports) { module.exports = core; return; }
  if (!R) return;

  /* ---------------- Gráficos ---------------- */
  let uid = 0;
  function momentum(m, ai) {
    const pts = parse(ai); if (pts.length < 2) return "";
    let d = 0; const ys = [0], cuts = [];
    pts.forEach((p, i) => { d += p.w === "a" ? 1 : -1; ys.push(d); if (i && p.set !== pts[i - 1].set) cuts.push(i); });
    const W = 320, H = 110, mx = Math.max(3, ...ys.map(Math.abs)), X = i => (i / (ys.length - 1)) * W, Y = v => H / 2 - (v / mx) * (H / 2 - 6);
    const line = ys.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(" "), area = `0,${H / 2} ${line} ${W},${H / 2}`, id = "mom" + ++uid;
    return `<figure class="vz-mom"><figcaption>Dominio del partido <small>punto a punto</small></figcaption>
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Evolución del partido punto a punto">
        <defs><clipPath id="${id}u"><rect x="0" y="0" width="${W}" height="${H / 2}"/></clipPath><clipPath id="${id}d"><rect x="0" y="${H / 2}" width="${W}" height="${H / 2}"/></clipPath></defs>
        <polygon points="${area}" fill="${col(m.a)}" opacity=".55" clip-path="url(#${id}u)"/><polygon points="${area}" fill="${col(m.b)}" opacity=".55" clip-path="url(#${id}d)"/>
        <line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="rgba(255,255,255,.35)" stroke-width="1"/>
        ${cuts.map(i => `<line x1="${X(i)}" x2="${X(i)}" y1="0" y2="${H}" stroke="rgba(255,255,255,.4)" stroke-dasharray="3 3"/>`).join("")}
        <polyline points="${line}" fill="none" stroke="#fff" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
      </svg><div class="vz-mom-k"><span style="--c:${col(m.a)}">${esc(nm(m.a))}</span><span style="--c:${col(m.b)}">${esc(nm(m.b))}</span></div></figure>`;
  }
  const pc = (x, y) => (y ? Math.round(100 * x / y) : null);
  function bar(m, lbl, va, vb, ra = "", rb = "", unit = "") {
    if (va == null && vb == null) return "";
    const A = va || 0, B = vb || 0, tot = A + B || 1;
    return `<div class="vz-row"><b class="${A > B ? "hi" : ""}">${va == null ? "–" : va + unit}${ra ? `<small>${ra}</small>` : ""}</b><span>${lbl}</span><b class="${B > A ? "hi" : ""}">${vb == null ? "–" : vb + unit}${rb ? `<small>${rb}</small>` : ""}</b>
      <div class="vz-bar"><i style="width:${(A / tot) * 100}%;--c:${col(m.a)}"></i><i style="width:${(B / tot) * 100}%;--c:${col(m.b)}"></i></div></div>`;
  }
  const section = (title, rows) => (rows.join("") ? `<section class="vz-sec"><h4>${title}</h4>${rows.join("")}</section>` : "");
  function html(m, ai) {
    if (!ai || !ai.st || !ai.st.n) return `<p class="vz-empty">Aún no hay puntos apuntados.</p>`;
    const st = ai.st, a = st.stats.a, b = st.stats.b, ps = pressure(ai), sets = perSet(ai);
    const faults = a.s1 > a.s1In || b.s1 > b.s1In || a.df || b.df, B = (...x) => bar(m, ...x);
    const head = `<div class="vz-head"><div style="--c:${col(m.a)}"><img src="${IMG(m.a)}" alt=""><b>${esc(nm(m.a))}</b></div><div class="vz-tot"><b>${a.pts}</b><span>puntos</span><b>${b.pts}</b></div><div style="--c:${col(m.b)}"><b>${esc(nm(m.b))}</b><img src="${IMG(m.b)}" alt=""></div></div>`;
    return `<div class="vz">${head}${momentum(m, ai)}
      ${section("Saque", [
        B("Puntos ganados con su saque", pc(a.srvWon, a.srvPts), pc(b.srvWon, b.srvPts), `${a.srvWon}/${a.srvPts}`, `${b.srvWon}/${b.srvPts}`, "%"),
        faults ? B("1.er saque dentro", pc(a.s1In, a.s1), pc(b.s1In, b.s1), `${a.s1In}/${a.s1}`, `${b.s1In}/${b.s1}`, "%") : "",
        faults ? B("Ganados con 1.er saque", pc(a.s1Won, a.s1In), pc(b.s1Won, b.s1In), "", "", "%") : "",
        faults ? B("Ganados con 2.º saque", pc(a.s2Won, a.s2), pc(b.s2Won, b.s2), "", "", "%") : "",
        faults ? B("Dobles faltas", a.df, b.df) : "",
        a.aces + b.aces ? B("Aces", a.aces, b.aces) : ""])}
      ${section("Resto", [B("Puntos ganados al resto", pc(a.rcvWon, b.srvPts), pc(b.rcvWon, a.srvPts), `${a.rcvWon}/${b.srvPts}`, `${b.rcvWon}/${a.srvPts}`, "%")])}
      ${section("Momentos decisivos", [
        ps.a.bpHad + ps.b.bpHad ? B("Bolas de break ganadas", ps.a.bpWon, ps.b.bpWon, `de ${ps.a.bpHad}`, `de ${ps.b.bpHad}`) : "",
        ps.a.bpFaced + ps.b.bpFaced ? B("Bolas de break salvadas", ps.a.bpSaved, ps.b.bpSaved, `de ${ps.a.bpFaced}`, `de ${ps.b.bpFaced}`) : "",
        ps.big ? B("Puntos de juego, set o partido ganados", ps.a.bigWon, ps.b.bigWon, `de ${ps.big}`, `de ${ps.big}`) : "",
        B("Mejor racha de puntos", a.bestStreak, b.bestStreak)])}
      ${sets.length ? `<section class="vz-sec"><h4>Puntos por set</h4><div class="vz-sets">${sets.map(s => `<div><small>${st.sets[s.set] && st.sets[s.set].st || (s.set === 2) ? "Super TB" : "Set " + (s.set + 1)}</small><div class="vz-sb"><i style="height:${(s.a / Math.max(1, s.a + s.b)) * 100}%;--c:${col(m.a)}"></i><i style="height:${(s.b / Math.max(1, s.a + s.b)) * 100}%;--c:${col(m.b)}"></i></div><span>${s.a}–${s.b}</span></div>`).join("")}</div></section>` : ""}
      <p class="vz-src">✓ Medido con el marcador del partido (${st.n} puntos).${faults ? "" : " Primer saque y dobles faltas aparecen cuando se marcan las faltas de saque."} Winners, errores, golpes por punto y mapas de calor llegarán cuando la visión con cámara fija sea fiable.</p></div>`;
  }
  root.TLCStats = { ...core, html, momentum };
})(typeof self !== "undefined" ? self : this);
