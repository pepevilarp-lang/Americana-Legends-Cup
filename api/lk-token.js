/* Token para entrar al directo de TLC LIVE (LiveKit).
   · Solo entra quien ya ha iniciado sesión y es jugador de la liga: se comprueba leyendo su ficha
     players/<uid> en Firestore con su propia sesión (lo deciden las reglas de Firestore).
   · Solo puede EMITIR quien está en LIVE_TEAM (por defecto, Pepe). Todos los demás reciben un token de solo mirar.
   · Hay un tope de espectadores a la vez (LK_MAX_VIEWERS, por defecto 15) para no gastar de golpe la cuota gratuita.
   Variables de Vercel: LIVEKIT_URL (wss://…), LIVEKIT_API_KEY, LIVEKIT_API_SECRET. Nunca van en el código.
   Si falta alguna responde 503 y la app vuelve sola al directo de móvil a móvil. */
const crypto = require("crypto");
const { jwt, hosts, maxViewers, uidOf, accessToken } = require("./_lk");

const PROJECT = process.env.FIREBASE_PROJECT_ID || "americana-legends-cup";
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;

/* Cuántos espectadores hay ahora mismo en la sala (si LiveKit no responde, se deja pasar: mejor mirar que no poder) */
async function viewersIn(room, { key, secret, url }) {
  try {
    const t = Math.floor(Date.now() / 1000);
    const admin = jwt(secret, { iss: key, sub: "tlc-server", nbf: t - 10, exp: t + 60, video: { roomList: true, roomAdmin: true, room } });
    const ac = new AbortController(), to = setTimeout(() => ac.abort(), 2500);
    const r = await fetch(`${url.replace(/^wss?:/, "https:").replace(/\/+$/, "")}/twirp/livekit.RoomService/ListParticipants`,
      { method: "POST", headers: { Authorization: `Bearer ${admin}`, "Content-Type": "application/json" }, body: JSON.stringify({ room }), signal: ac.signal });
    clearTimeout(to);
    if (!r.ok) return 0;
    const j = await r.json();
    return (j.participants || []).filter(p => String(p.identity || "").startsWith("v-")).length;
  } catch (_) { return 0; }
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  const key = process.env.LIVEKIT_API_KEY, secret = process.env.LIVEKIT_API_SECRET, url = process.env.LIVEKIT_URL;
  if (!key || !secret || !url) return res.status(503).json({ error: "nolk" });

  const { idToken, mid, role } = req.body || {};
  if (!idToken || typeof mid !== "string" || !/^[\w.-]{1,80}$/.test(mid)) return res.status(400).json({ error: "bad request" });
  const uid = uidOf(idToken);
  if (!uid) return res.status(400).json({ error: "bad token" });

  // quién es: su ficha de jugador, leída con su propia sesión
  let r;
  try { r = await fetch(`${BASE}/players/${encodeURIComponent(uid)}`, { headers: { Authorization: `Bearer ${idToken}` } }); }
  catch (_) { return res.status(502).json({ error: "firestore unreachable" }); }
  if (r.status === 401 || r.status === 403 || r.status === 404) return res.status(403).json({ error: "not a member" });
  if (!r.ok) return res.status(502).json({ error: "firestore", status: r.status });
  const f = ((await r.json()).fields) || {};
  const player = f.player && f.player.stringValue;
  if (!player || !/^[\w-]{1,32}$/.test(player)) return res.status(403).json({ error: "not a member" });

  const host = role === "host";
  if (host && !hosts().includes(player)) return res.status(403).json({ error: "not host" });

  const room = `tlc-${mid}`, max = maxViewers();
  if (!host && (await viewersIn(room, { key, secret, url })) >= max) return res.status(429).json({ error: "full", max });

  // el emisor siempre con la misma identidad (si reconecta, sustituye a su sesión anterior); cada espectador, una propia
  const identity = host ? `host-${player}` : `v-${player}-${crypto.randomBytes(3).toString("hex")}`;
  const token = accessToken({ key, secret, room, identity, name: player, host, ttl: host ? 8 * 3600 : 3 * 3600 });
  res.status(200).json({ url, token, room, identity, host, max });
};
