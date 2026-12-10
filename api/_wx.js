/* Previsión del tiempo para la hora del partido (Open-Meteo: gratis, sin clave).
   Devuelve la condición en las mismas palabras que la encuesta de después del partido,
   para cruzarla con el historial del rival. */
const LAT = 41.39, LON = 2.17;   // Barcelona
const DESC = { "Mucho viento": "viento fuerte 🌬️", "Calor intenso": "calor fuerte 🥵", "Frío": "frío 🥶", "Llovizna": "llovizna 🌦️",
  "Partido después de lluvia / pista pesada": "pista pesada por la lluvia 🌧️", "Humedad alta": "mucha humedad 💧", "Viento ligero": "algo de viento 🍃" };

async function forecast(days = 3) {
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&hourly=temperature_2m,relative_humidity_2m,precipitation,precipitation_probability,weather_code,is_day,wind_speed_10m,wind_gusts_10m&past_days=1&forecast_days=${days}&timezone=Europe%2FMadrid&wind_speed_unit=kmh`;
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
  try { const r = await fetch(u, { signal: ctl.signal }); if (!r.ok) return null; return await r.json(); }
  catch (_) { return null; } finally { clearTimeout(t); }
}
/* Condición prevista el día `date` a la hora `time` («HH:MM»; sin hora, las 18:00) */
function condAt(fc, date, time) {
  if (!fc || !fc.hourly || !date) return null;
  const H = fc.hourly, hh = String(time || "18:00").slice(0, 2), key = `${date}T${hh}:00`, i = H.time.indexOf(key);
  if (i < 0) return null;
  const wind = Math.max(H.wind_speed_10m[i] || 0, (H.wind_gusts_10m[i] || 0) * 0.6), temp = H.temperature_2m[i], rh = H.relative_humidity_2m[i];
  const rainNow = H.precipitation[i] || 0, rainBefore = H.precipitation.slice(Math.max(0, i - 12), i).reduce((s, x) => s + (x || 0), 0);
  if (rainNow >= 0.2 && rainNow < 2) return "Llovizna";
  if (rainBefore >= 2) return "Partido después de lluvia / pista pesada";
  if (wind >= 25) return "Mucho viento";
  if (temp >= 30) return "Calor intenso";
  if (temp <= 8) return "Frío";
  if (rh >= 88) return "Humedad alta";
  if (wind >= 15) return "Viento ligero";
  return null;   // condiciones normales
}

/* ---------- Para mostrarlo: una «foto» del tiempo a una hora concreta ---------- */
// código WMO de Open-Meteo → icono y palabra corta
function sky(code, day) {
  if (code === 0) return day ? ["☀️", "Despejado"] : ["🌙", "Despejado"];
  if (code === 1) return day ? ["🌤️", "Casi despejado"] : ["🌙", "Casi despejado"];
  if (code === 2) return ["⛅", "Nubes y claros"];
  if (code === 3) return ["☁️", "Nublado"];
  if (code === 45 || code === 48) return ["🌫️", "Niebla"];
  if (code >= 51 && code <= 57) return ["🌦️", "Llovizna"];
  if (code >= 61 && code <= 67) return ["🌧️", code >= 65 ? "Lluvia fuerte" : "Lluvia"];
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ["❄️", "Nieve"];
  if (code >= 80 && code <= 82) return ["🌦️", "Chubascos"];
  if (code >= 95 && code <= 99) return ["⛈️", "Tormenta"];
  return ["🌡️", "Tiempo variable"];
}
function slotIdx(fc, date, time) {
  if (!fc || !fc.hourly || !date) return -1;
  const hh = String(time || "18:00").slice(0, 2).padStart(2, "0");
  return fc.hourly.time.indexOf(`${date}T${hh}:00`);
}
/* Tiempo previsto a la hora i: {t, temp, rain (% de probabilidad), mm, wind, gust, hum, ic, lb, cond} */
function slot(fc, i) {
  const H = fc && fc.hourly; if (!H || i < 0 || i >= H.time.length) return null;
  const [ic, lb] = sky(H.weather_code ? H.weather_code[i] : -1, H.is_day ? H.is_day[i] : 1);
  const date = H.time[i].slice(0, 10), time = H.time[i].slice(11, 16);
  return { t: H.time[i], temp: Math.round(H.temperature_2m[i]), rain: Math.round((H.precipitation_probability || [])[i] || 0), mm: Math.round((H.precipitation[i] || 0) * 10) / 10,
    wind: Math.round(H.wind_speed_10m[i] || 0), gust: Math.round(H.wind_gusts_10m[i] || 0), hum: Math.round(H.relative_humidity_2m[i] || 0), ic, lb, cond: condAt(fc, date, time) };
}
const slotAt = (fc, date, time) => slot(fc, slotIdx(fc, date, time));
/* Todas las horas de juego (8:00–23:00) de hoy en adelante: es lo que recibe la app */
function slots(fc, today) {
  const H = fc && fc.hourly; if (!H) return [];
  const out = [];
  for (let i = 0; i < H.time.length; i++) { const h = Number(H.time[i].slice(11, 13)); if (H.time[i].slice(0, 10) >= today && h >= 8 && h <= 23) out.push(slot(fc, i)); }
  return out;
}
/* Línea corta para el aviso: «🌦️ 14º · lluvia 40% · viento 18 km/h». Solo lo que importa */
function line(sl) {
  if (!sl) return "";
  return [`${sl.ic} ${sl.temp}º`, sl.rain >= 30 ? `lluvia ${sl.rain}%` : "", Math.max(sl.wind, Math.round(sl.gust * 0.6)) >= 15 ? `viento ${sl.wind} km/h` : ""].filter(Boolean).join(" · ");
}
module.exports = { forecast, condAt, DESC, sky, slot, slotAt, slots, line };
