# El tiempo en TLC (Open-Meteo)

Gratis, sin clave, sin tarjeta. Barcelona (41.39, 2.17), zona Europe/Madrid.

## Dónde aparece
- **Cartel del partido**: una etiqueta junto a la pista (`🌦️ 14º · 60%`), resaltada si el tiempo afecta al juego.
- **Ficha del partido** (solo si no está terminado): tarjeta con temperatura, lluvia, viento, humedad, franja de 5 horas con la del partido marcada y un consejo si hay condición rara.
- **Aviso «Hoy/Mañana juegas»**: una sola línea corta (`🌧️ 12º · lluvia 60% · viento 22 km/h`). Solo suma lluvia (≥30 %) o viento (≥15 km/h) si importan. Si el rival tiene historial con esa condición, una frase más.

## Cómo funciona
- `api/_wx.js`: lógica común (iconos WMO, `slotAt`, `slots`, `line`, `condAt`).
- `api/tiempo.js`: previsión de 7 días en franjas de 8:00 a 23:00. Caché de 30 min en la red de Vercel (`s-maxage=1800`): toda la liga comparte **una** llamada a Open-Meteo cada 30 min. Si falla: 502 sin caché.
- `tiempo.js` (cliente): guarda en `localStorage` (`am_wx`), recarga al abrir, al volver a la app y cada 10 min; repinta solo si hay datos nuevos.
- Open-Meteo solo da previsión a 7 días: antes de eso la ficha lo explica.

Pruebas: `node tests/wx.test.js`.
