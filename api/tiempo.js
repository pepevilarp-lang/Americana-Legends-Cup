/* Tiempo previsto para las horas de juego (Open-Meteo: gratis y sin clave).
   La respuesta se guarda 30 min en la red de Vercel: toda la liga comparte UNA sola llamada a Open-Meteo.
   GET /api/tiempo → { at, slots: [{ t, temp, rain, mm, wind, gust, hum, ic, lb, cond }] } (cada hora de 8:00 a 23:00, 7 días) */
const WX = require("./_wx.js");

module.exports = async (req, res) => {
  const fc = await WX.forecast(7);
  if (!fc || !fc.hourly) { res.setHeader("Cache-Control", "no-store"); return res.status(502).json({ error: "sin previsión" }); }
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());   // AAAA-MM-DD en Madrid
  res.setHeader("Cache-Control", "public, s-maxage=1800, stale-while-revalidate=7200");
  res.status(200).json({ at: Date.now(), slots: WX.slots(fc, today) });
};
