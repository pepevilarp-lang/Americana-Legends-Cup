/* =====================================================================
   AGENDA INTELIGENTE · motor (sin pantalla)
   Lo usan la app (agenda.js) y los recordatorios del servidor (api/daily.js),
   así que no depende del navegador. Fechas en texto «AAAA-MM-DD».

   Disponibilidad de un jugador (documento avail/<jugador>):
     { hours:{ "1":["19:30","23:00"], "5":["15:30","23:00"] },   // NUEVO: desde–hasta por día de la semana (0 = domingo)
       days:[1,2,4],          // (formato antiguo, se sigue entendiendo) días de la semana que suele poder
       wk:["t","n"],           // franjas entre semana
       we:["m","md"],          // franjas en fin de semana
       marks:{ "2026-11-21":"no", "2026-11-23":"si" },   // excepciones de días concretos
       at: 1731900000000 }
   ===================================================================== */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.AgendaCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const FRANJAS = [
    { k: "m",  label: "Mañana",   hint: "9 a 13 h",  from: 9,  to: 13, def: "10:00" },
    { k: "md", label: "Mediodía", hint: "13 a 16 h", from: 13, to: 16, def: "14:00" },
    { k: "t",  label: "Tarde",    hint: "16 a 20 h", from: 16, to: 20, def: "18:30" },
    { k: "n",  label: "Noche",    hint: "20 a 23 h", from: 20, to: 23, def: "20:30" },
  ];
  const FK = Object.fromEntries(FRANJAS.map(f => [f.k, f]));
  const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  const DIAS_C = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  const MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

  const pd = s => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const ymd = d => d.toISOString().slice(0, 10);
  const addDays = (s, n) => { const t = pd(s); t.setUTCDate(t.getUTCDate() + n); return ymd(t); };
  const dow = s => pd(s).getUTCDay();
  const diff = (a, b) => Math.round((pd(b) - pd(a)) / 864e5);
  const isWeekend = s => { const w = dow(s); return w === 0 || w === 6; };
  const fmtDay = s => { const [, m, d] = s.split("-").map(Number); return `${DIAS_C[dow(s)]} ${d} ${MES[m - 1]}`; };
  const hhmm = t => { const [h, m] = String(t || "0:0").split(":").map(Number); return h + (m || 0) / 60; };
  const franjaOf = time => { const h = hhmm(time); return (FRANJAS.find(f => h >= f.from && h < f.to) || (h < 9 ? FRANJAS[0] : FRANJAS[3])).k; };

  const MATCH = 1.5;                                   // un partido ocupa hora y media
  const fmtH = h => `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}`;

  /* Horas por día de la semana (desde–hasta). Las agendas antiguas (días + franjas) se traducen al vuelo */
  function toHours(av) {
    if (!av) return {};
    if (av.hours && typeof av.hours === "object") return av.hours;
    const out = {};
    if (!Array.isArray(av.days)) return out;
    // formato con horas guardado dentro de «days» (así valen las reglas de Firestore publicadas): ["1@19:30-23:00", …]
    if (av.days.some(x => typeof x === "string" && x.includes("@"))) {
      av.days.forEach(x => { const m = /^(\d)@(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(String(x)); if (m) out[m[1]] = [m[2], m[3]]; });
      return out;
    }
    av.days.forEach(d => {
      const g = ((d === 0 || d === 6) ? av.we : av.wk) || [];
      if (!g.length) return;
      const fs = g.map(k => FK[k]).filter(Boolean);
      out[d] = [fmtH(Math.min(...fs.map(f => f.from))), fmtH(Math.max(...fs.map(f => f.to)))];
    });
    return out;
  }
  const okRange = r => Array.isArray(r) && hhmm(r[1]) - hhmm(r[0]) >= MATCH;

  /* ¿Tiene agenda útil? */
  function filled(av) { const h = toHours(av); return Object.values(h).some(okRange); }

  /* Días entre semana (lunes a viernes) con al menos hora y media libre. La liga exige al menos MIN_WEEK. */
  const MIN_WEEK = 3;
  function weekSlots(av) { const h = toHours(av); return [1, 2, 3, 4, 5].filter(d => okRange(h[d])).length; }
  const complete = av => weekSlots(av) >= MIN_WEEK;

  /* Rango de horas a las que un jugador puede EMPEZAR un partido ese día: [desde, hasta] · null = no puede · undefined = no se sabe */
  function dayRange(av, date) {
    const mk = av && av.marks && av.marks[date];
    if (mk === "no") return null;
    if (!filled(av)) return mk === "si" ? [9, 23 - MATCH] : undefined;
    const r = toHours(av)[dow(date)];
    if (!okRange(r)) return mk === "si" ? [9, 23 - MATCH] : null;
    return [hhmm(r[0]), hhmm(r[1]) - MATCH];
  }
  /* Ventana de inicio dentro de una franja: intersección de su rango con la franja */
  function startWin(av, date, f) {
    const r = dayRange(av, date);
    if (r === undefined) return undefined;
    if (r === null) return null;
    const lo = Math.max(r[0], f.from), hi = Math.min(r[1], f.to - .25);
    return lo <= hi ? [lo, hi] : null;
  }
  const HOLI = ["12-24", "12-25", "12-31", "01-01", "01-06"];
  const ceilQ = h => Math.ceil(h * 4 - 1e-9) / 4;

  /* Historial: en qué día de la semana y franja ha jugado cada uno sus partidos con fecha y hora */
  function history(matches, pid) {
    const h = {};
    (matches || []).forEach(m => {
      if (!m || !m.date || !m.time || (m.a !== pid && m.b !== pid)) return;
      const k = `${dow(m.date)}|${franjaOf(m.time)}`; h[k] = (h[k] || 0) + 1;
    });
    return h;
  }

  /* Estado de un jugador en un día y franja: "sure" | "yes" | "no" | "unknown" */
  function status(av, date, f) {
    const w = startWin(av, date, FK[f] || f);
    if (w === undefined) return "unknown";
    if (w === null) return "no";
    return av && av.marks && av.marks[date] === "si" ? "sure" : "yes";
  }

  /* Hora habitual de cada franja, aprendida de los partidos ya jugados (los de la pareja pesan el triple) */
  function prefTimes(matches, a, b) {
    const count = {};
    (matches || []).forEach(m => {
      if (!m || !m.time || !/^\d{1,2}:\d{2}$/.test(m.time)) return;
      const w = (m.a === a || m.b === a || m.a === b || m.b === b) ? 3 : 1, f = franjaOf(m.time);
      count[f] = count[f] || {}; count[f][m.time] = (count[f][m.time] || 0) + w;
    });
    const out = {};
    FRANJAS.forEach(f => { const c = count[f.k]; out[f.k] = c ? Object.entries(c).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0][0] : f.def; });
    return out;
  }

  /* Propuesta de huecos para un partido.
     o = { a, b, avA, avB, today, nowHour, winStart, winEnd, busy:{[pid]:[fechas]}, prefTime, max, minNotice } */
  function suggest(o) {
    const max = o.max || 4, notice = o.minNotice == null ? 2 : o.minNotice;
    const pref = o.prefTime || {};
    const late = !!o.winEnd && o.winEnd < o.today;
    let start = o.winStart && o.winStart > o.today ? o.winStart : o.today;
    let end = late ? addDays(o.today, 14) : (o.winEnd || addDays(o.today, 14));
    const extended = !late && diff(start, end) < 1;              // casi sin margen: se mira también la semana siguiente
    if (extended) end = addDays(end, 7);
    if (o.minDay && o.minDay > start) start = o.minDay;
    const busyA = new Set((o.busy && o.busy[o.a]) || []), busyB = new Set((o.busy && o.busy[o.b]) || []);
    const hA = (o.hist && o.hist[o.a]) || {}, hB = (o.hist && o.hist[o.b]) || {};
    const both = [], pending = [], near = [], blind = [];
    for (let d = start; d <= end; d = addDays(d, 1)) {
      if (busyA.has(d) || busyB.has(d)) continue;               // ese día uno de los dos ya juega otro partido
      const dd = diff(o.today, d);
      for (const f of FRANJAS) {
        if (dd === 0 && (o.nowHour == null ? 24 : o.nowHour) > f.from - notice) continue;   // hoy, sin antelación suficiente
        if (o.skip && o.skip.includes(d)) continue;
        if (o.useHistory && HOLI.includes(d.slice(5))) continue;      // la IA no fija en Nochebuena, Navidad, Nochevieja, Año Nuevo ni Reyes                // fecha descartada (p. ej. «no podemos» ese día)
        const sa = status(o.avA, d, f.k), sb = status(o.avB, d, f.k);
        // hora concreta: la habitual de la pareja si cae dentro de lo que pueden los dos; si no, lo antes posible
        const wa = startWin(o.avA, d, f) || [f.from, f.to - .5], wb = startWin(o.avB, d, f) || [f.from, f.to - .5];
        const lo = Math.max(wa[0], wb[0]), hi = Math.min(wa[1], wb[1]);
        if (lo > hi) continue;
        const pt = pref[f.k] && hhmm(pref[f.k]), tm = pt && pt >= lo && pt <= hi ? pref[f.k] : fmtH(Math.min(ceilQ(lo), hi));
        const okA = sa === "yes" || sa === "sure", okB = sb === "yes" || sb === "sure";
        let score = -dd * 2 - (dd === 0 ? 18 : dd === 1 ? 4 : 0) + (isWeekend(d) ? 3 : 0);
        if (busyA.has(addDays(d, -1)) || busyA.has(addDays(d, 1)) || busyB.has(addDays(d, -1)) || busyB.has(addDays(d, 1))) score -= 6;
        if (o.winEnd && d > o.winEnd && !late) score -= 25;      // fuera de plazo: solo si no hay otra cosa
        score += (sa === "sure" ? 12 : 0) + (sb === "sure" ? 12 : 0);
        // a esa hora y ese día de la semana ya han jugado antes: más probable que les vaya bien
        const hk = `${dow(d)}|${f.k}`, ha = hA[hk] || 0, hb = hB[hk] || 0;
        score += Math.min(ha, 3) * 4 + Math.min(hb, 3) * 4 + (ha && hb ? 10 : 0);
        const slot = { date: d, f: f.k, time: tm, key: `${d}|${tm}`, a: sa, b: sb, outside: !!(o.winEnd && d > o.winEnd), hist: !!(ha && hb) };
        if (okA && okB) both.push({ ...slot, score: 100 + score });
        else if (o.useHistory && ha && hb && sa !== "no" && sb !== "no") both.push({ ...slot, score: 70 + score, byHistory: true });
        else if ((okA && sb === "unknown") || (okB && sa === "unknown")) pending.push({ ...slot, score: 40 + score, waiting: okA ? o.b : o.a });
        else if (okA || okB) near.push({ ...slot, score: 10 + score, cant: okA ? o.b : o.a });
        else if (o.useHistory && sa === "unknown" && sb === "unknown") {
          // ninguno tiene agenda: lo más típico (tardes entre semana, mañanas de finde) y lo que cada uno suele jugar
          const typ = isWeekend(d) ? (f.k === "m" ? 8 : f.k === "t" ? 4 : 0) : (f.k === "n" ? 8 : f.k === "t" ? 5 : 0);
          blind.push({ ...slot, score: 5 + score + typ + Math.min(ha + hb, 4) * 3 });
        }
      }
    }
    const pick = list => {
      const byDay = {};
      list.forEach(s => { if (!byDay[s.date] || s.score > byDay[s.date].score) byDay[s.date] = s; });
      return Object.values(byDay).sort((x, y) => y.score - x.score || x.date.localeCompare(y.date)).slice(0, max)
        .sort((x, y) => x.date.localeCompare(y.date));
    };
    const missing = [[o.a, o.avA], [o.b, o.avB]].filter(([, av]) => !filled(av)).map(([p]) => p);
    const slots = pick(both);
    return {
      status: slots.length ? "ok" : missing.length ? "needsAvail" : "noCommon",
      slots, pending: pick(pending), near: pick(near).slice(0, 3), blind: pick(blind).slice(0, 1), missing, late, extended,
      window: { start, end },
    };
  }

  /* Primer hueco que han marcado los dos (y que aún no ha pasado) */
  function agreed(plan, a, b, today) {
    const pa = (plan && plan.picks && plan.picks[a]) || [], pb = (plan && plan.picks && plan.picks[b]) || [];
    return pa.filter(k => pb.includes(k) && k.split("|")[0] >= today).sort()[0] || null;
  }

  /* Texto corto para un hueco: «jue 20 nov · 18:30» */
  const label = s => `${fmtDay(s.date || s.split("|")[0])} · ${s.time || s.split("|")[1]}`;

  /* Fecha que fija la app sola: el mejor hueco común (agenda + historial), con al menos un día de margen */
  function autoPick(o) {
    const r = suggest({ ...o, max: 1, minDay: addDays(o.today, 2), useHistory: true });
    // 1º lo que encaja a los dos · 2º la agenda del que la tiene (el otro está obligado a rellenarla) · 3º lo más típico
    const s = r.slots[0] || (r.pending[0] && { ...r.pending[0], byAgendaOf: r.pending[0].waiting === o.a ? o.b : o.a }) || (r.blind[0] && { ...r.blind[0], blind: true });
    if (!s || (s.outside && !r.late)) return null;
    return s;
  }

  /* ¿La fecha fijada sigue valiendo para los dos? (para mover sola los partidos que fijó la app) */
  function stillOk(m, avA, avB) {
    if (!m.date || !m.time) return true;
    const t = hhmm(m.time);
    return [avA, avB].every(av => { const r = dayRange(av, m.date); return r === undefined || (r !== null && t >= r[0] - .01 && t <= r[1] + .01); });
  }

  /* Agenda con horas → documento que aceptan las reglas (days/wk/we/marks/at) */
  const encode = (hours, marks) => ({ days: Object.entries(hours).filter(([, r]) => okRange(r)).map(([d, r]) => `${d}@${r[0]}-${r[1]}`), wk: [], we: [], marks: marks || {}, at: Date.now() });

  return { FRANJAS, FK, DIAS, DIAS_C, MIN_WEEK, MATCH, toHours, encode, dayRange, stillOk, fmtH, hhmm, weekSlots, complete, history, filled, status, prefTimes, suggest, autoPick, agreed, label, fmtDay, addDays, diff, dow, isWeekend, franjaOf };
});
