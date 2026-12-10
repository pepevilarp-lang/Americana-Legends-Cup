/* =====================================================================
   TLC · Tiempo del partido
   ---------------------------------------------------------------------
   Previsión de Open-Meteo (gratis, sin clave) para la hora de cada partido.
   La app no llama a Open-Meteo: pide /api/tiempo, que Vercel guarda 30 min
   para toda la liga. Se ve en la ficha del partido (tarjeta con la franja de
   horas y un consejo) y como chip en el cartel. Los avisos llevan solo una línea.
   ===================================================================== */
(function () {
  "use strict";
  const KEY = "am_wx", TTL = 30 * 60 * 1000;
  let D = null, sig = "";                                      // D = { at, map: {"AAAA-MM-DDTHH:00": hora} }
  const index = (at, slots) => { const map = {}; (slots || []).forEach(x => (map[x.t] = x)); return { at, map }; };
  const mk = slots => (slots || []).map(x => x.t + x.temp + x.ic + x.rain + x.wind).join("|");
  const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Madrid" });
  try { const c = JSON.parse(localStorage.getItem(KEY) || "null"); if (c && c.slots && Date.now() - c.at < 6 * 3600e3) { D = index(c.at, c.slots); sig = mk(c.slots); } } catch (_) {}

  async function load() {
    if (D && Date.now() - D.at < TTL) return;
    try {
      const r = await fetch("/api/tiempo"); if (!r.ok) return;
      const j = await r.json(); if (!Array.isArray(j.slots) || !j.slots.length) return;
      try { localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), slots: j.slots })); } catch (_) {}
      const s2 = mk(j.slots); D = index(Date.now(), j.slots);
      if (s2 !== sig) { sig = s2; if (typeof render === "function") render(); }   // solo se repinta si algo ha cambiado
    } catch (_) {}
  }
  window.addEventListener("load", () => setTimeout(load, 700));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
  setInterval(() => { if (!document.hidden) load(); }, 10 * 60 * 1000);

  const hh = m => String(m.time || "18:00").slice(0, 2).padStart(2, "0");
  const slotFor = m => (D && m && m.date && !(typeof result === "function" && result(m)) ? D.map[`${m.date}T${hh(m)}:00`] || null : null);

  const COND = { "Llovizna": "Pista húmeda", "Partido después de lluvia / pista pesada": "Pista pesada", "Mucho viento": "Mucho viento", "Calor intenso": "Calor fuerte", "Frío": "Frío", "Humedad alta": "Humedad alta", "Viento ligero": "Algo de viento" };
  const TIP = {
    "Llovizna": "Pista resbaladiza: cuida los apoyos y cuenta con que la bola se frene.",
    "Partido después de lluvia / pista pesada": "Pista pesada tras la lluvia: la bola bota menos y va más lenta.",
    "Mucho viento": "Mucho viento: lanza la bola más baja y no te fíes de los globos.",
    "Calor intenso": "Calor fuerte: bebe en cada cambio de lado y ahorra energía en los puntos largos.",
    "Frío": "Frío: calienta más tiempo y recuerda que la bola va más lenta.",
    "Humedad alta": "Humedad alta: la bola pesa más y bota menos.",
    "Viento ligero": "Algo de viento: ojo con el saque y con los globos.",
  };

  /* Chip corto para el cartel: «🌦️ 14º · 60%» (solo si hay previsión; la lluvia solo si pasa del 40%) */
  function chip(m) {
    const s = slotFor(m); if (!s) return "";
    const bad = !!s.cond || s.rain >= 50;
    return `<span class="wx-chip${bad ? " bad" : ""}" title="${esc(s.lb)}${s.cond ? " · " + esc(COND[s.cond] || s.cond) : ""}">${s.ic} ${s.temp}º${s.rain >= 40 ? ` · ${s.rain}%` : ""}</span>`;
  }

  /* Tarjeta completa para la ficha del partido */
  function card(m) {
    if (!m || !m.date || (typeof result === "function" && result(m))) return "";
    const s = slotFor(m);
    if (!s) {
      // aún no hay previsión (más de 7 días) o todavía no ha cargado
      return D && m.date > today() ? `<p class="mini wx-later">🌤️ La previsión del tiempo aparece cuando falten 7 días.</p>` : "";
    }
    const h = Number(hh(m)), hours = [];
    for (let k = h - 1; k <= h + 3; k++) { const x = D.map[`${m.date}T${String(k).padStart(2, "0")}:00`]; if (x) hours.push({ x, on: k === h }); }
    const tip = s.cond ? TIP[s.cond] : "", bad = !!s.cond || s.rain >= 50;
    return `<section class="wx${bad ? " bad" : ""}" aria-label="Tiempo previsto para el partido">
      <div class="wx-main"><span class="wx-ic" aria-hidden="true">${s.ic}</span>
        <div class="wx-t"><b class="num">${s.temp}º</b><span>${esc(s.lb)}</span></div>
        <div class="wx-k"><b>Previsión</b><small>${esc(fmtDay(m.date))} · ${m.time ? esc(m.time) : "18:00 (sin hora fijada)"}</small></div></div>
      <div class="wx-chips"><span>💧 ${s.rain}% de lluvia</span><span>🌬️ ${s.wind} km/h</span><span>💦 ${s.hum}% humedad</span></div>
      ${hours.length > 1 ? `<div class="wx-strip" role="list">${hours.map(({ x, on }) => `<div role="listitem" class="${on ? "on" : ""}"><small>${x.t.slice(11, 13)}h</small><i aria-hidden="true">${x.ic}</i><b class="num">${x.temp}º</b><em>${x.rain >= 30 ? x.rain + "%" : ""}</em></div>`).join("")}</div>` : ""}
      ${tip ? `<p class="wx-tip"><b>${esc(COND[s.cond] || s.cond)}.</b> ${esc(tip)}</p>` : ""}
      <p class="wx-src">Open-Meteo · Barcelona · se actualiza cada 30 min</p></section>`;
  }

  window.TLCWx = { chip, card, slotFor, load };
})();
