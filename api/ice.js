/* Servidores para que los móviles se conecten en el directo (TLC LIVE).
   STUN siempre. TURN (para redes móviles que no dejan conectar directo) solo si está configurado:
   - Open Relay de Metered (20 GB/mes gratis, sin tarjeta: al acabarse deja de funcionar, nunca cobra):
     METERED_DOMAIN (p. ej. tlc.metered.live) + METERED_API_KEY
   - Cloudflare Realtime TURN (1.000 GB/mes gratis): CF_TURN_KEY_ID + CF_TURN_API_TOKEN
   - o cualquier TURN: TURN_URLS (separadas por comas) + TURN_USER + TURN_PASS
   Las claves viven en las variables de entorno de Vercel, nunca en el código. */
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const ice = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];
  if (process.env.METERED_DOMAIN && process.env.METERED_API_KEY) {
    try {
      const host = process.env.METERED_DOMAIN.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      const r = await fetch(`https://${host}/api/v1/turn/credentials?apiKey=${encodeURIComponent(process.env.METERED_API_KEY)}`);
      const j = await r.json();
      if (Array.isArray(j)) ice.push(...j.filter(x => x && x.urls && String(x.urls).includes("turn")));
    } catch (_) {}
  } else if (process.env.CF_TURN_KEY_ID && process.env.CF_TURN_API_TOKEN) {
    try {
      const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${process.env.CF_TURN_KEY_ID}/credentials/generate-ice-servers`,
        { method: "POST", headers: { Authorization: `Bearer ${process.env.CF_TURN_API_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ ttl: 4 * 3600 }) });
      const j = await r.json();
      if (j.iceServers) ice.push(...[].concat(j.iceServers));
    } catch (_) {}
  } else if (process.env.TURN_URLS && process.env.TURN_USER && process.env.TURN_PASS) {   // p. ej. credencial fija de Metered (Free Trial, sin tarjeta)
    ice.push({ urls: process.env.TURN_URLS.split(",").map(u => u.trim()).filter(Boolean), username: process.env.TURN_USER, credential: process.env.TURN_PASS });
  }
  res.status(200).json({ iceServers: ice, turn: ice.length > 1 });
};
