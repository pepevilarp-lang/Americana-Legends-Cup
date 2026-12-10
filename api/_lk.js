/* Utilidades de LiveKit (el vídeo del directo). Los archivos de /api que empiezan por "_" no son funciones.
   Sin dependencias: el token de acceso de LiveKit es un JWT firmado con HMAC-SHA256. */
const crypto = require("crypto");

const b64u = b => Buffer.from(b).toString("base64url");

/* Firma un JWT HS256 con el secret de LiveKit */
function jwt(secret, payload) {
  const h = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" })), p = b64u(JSON.stringify(payload));
  return `${h}.${p}.${crypto.createHmac("sha256", secret).update(`${h}.${p}`).digest("base64url")}`;
}

/* Quién puede emitir: LIVE_TEAM (variable de Vercel, separada por comas). Por defecto solo Pepe, igual que config.js */
const hosts = () => String(process.env.LIVE_TEAM || "pepe").split(",").map(s => s.trim()).filter(Boolean);

/* Tope de espectadores a la vez. Cada espectador gasta minutos del plan gratuito: mejor un tope que quedarse sin cuota a mitad de mes */
const maxViewers = () => { const n = parseInt(process.env.LK_MAX_VIEWERS, 10); return n > 0 && n <= 90 ? n : 15; };

/* uid de Firebase dentro del idToken. No se confía en él: la comprobación real la hace Firestore al leer con ese mismo token */
function uidOf(idToken) {
  try {
    const p = JSON.parse(Buffer.from(String(idToken).split(".")[1], "base64url").toString("utf8"));
    const u = p.user_id || p.sub;
    return typeof u === "string" && /^[A-Za-z0-9_-]{6,128}$/.test(u) ? u : "";
  } catch (_) { return ""; }
}

/* Token de acceso de un participante. Solo emite (canPublish) quien lo pide como host y está en LIVE_TEAM; el resto, solo mira */
function accessToken({ key, secret, room, identity, name, host, ttl }) {
  const t = Math.floor(Date.now() / 1000);
  return jwt(secret, {
    iss: key, sub: identity, name: name || identity, nbf: t - 10, iat: t, exp: t + (ttl || 7200),
    video: { room, roomJoin: true, canSubscribe: true, canPublish: !!host, canPublishData: false, canUpdateOwnMetadata: false },
  });
}

module.exports = { jwt, hosts, maxViewers, uidOf, accessToken };
