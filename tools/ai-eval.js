/* Evaluación del Marcador IA con datos REALES de partidos (no simulados).
   Uso:  curl -s "https://<web>/api/stats?key=…" > datos.json && node tools/ai-eval.js datos.json [--export ejemplos.jsonl]
   - Mide, por nivel de confianza, cuántas propuestas de la IA coincidieron con la decisión final
     (confirmada o corregida por los jugadores) y cuántas veces hubo que deshacer un punto automático.
   - Con --export saca un ejemplo etiquetado por punto (eventos vistos + resultado final) para
     entrenar/ajustar el modelo FUERA de producción. Un modelo nuevo solo se publica si mejora estas cifras. */
const fs = require("fs");
const [, , file, flag, outFile] = process.argv;
if (!file) { console.error("uso: node tools/ai-eval.js datos.json [--export ejemplos.jsonl]"); process.exit(1); }
const data = JSON.parse(fs.readFileSync(file, "utf8")), matches = data.matches || {};
const by = {}, ex = []; let auto = 0, autoUndone = 0, manual = 0, ignored = 0, total = 0;
for (const [id, m] of Object.entries(matches)) {
  const log = (m.ai && m.ai.log) || []; if (!log.length) continue;
  for (const e of log) {
    total++;
    if (e.how === "manual") manual++;
    if (e.how === "ignorado") { ignored++; continue; }
    if (e.how === "auto") { auto++; if (e.undone) autoUndone++; }
    if (!e.pred || !e.final) continue;
    const c = e.pred.c || "?", B = by[c] = by[c] || { n: 0, ok: 0 };
    B.n++; if (!e.undone && e.pred.w === e.final.w && e.pred.k.replace("?", "") === e.final.k) B.ok++;
    ex.push({ match: id, n: e.n, events: e.ev || [], coverage: e.cov, pred: e.pred, label: e.undone ? null : e.final, how: e.how });
  }
}
console.log(`Decisiones registradas: ${total} · manuales: ${manual} · ignoradas: ${ignored}`);
console.log(`Automáticas: ${auto} · deshechas después: ${autoUndone}${auto ? ` (${Math.round(100 * autoUndone / auto)} %)` : ""}`);
for (const c of ["alta", "media", "baja"]) if (by[c]) console.log(`Confianza ${c}: ${by[c].ok}/${by[c].n} aciertos (${Math.round(100 * by[c].ok / by[c].n)} %)`);
if (!total) console.log("Aún no hay partidos jugados con el Marcador IA.");
if (flag === "--export" && outFile) { fs.writeFileSync(outFile, ex.map(x => JSON.stringify(x)).join("\n")); console.log(`Exportados ${ex.length} ejemplos etiquetados a ${outFile}`); }
