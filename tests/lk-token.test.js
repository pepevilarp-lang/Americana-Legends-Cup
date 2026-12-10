/* Pruebas del endpoint de tokens de LiveKit: node tests/lk-token.test.js
   Firestore y LiveKit van simulados: no sale ninguna petición a la red. */
const assert = require("assert");
const crypto = require("crypto");
let n = 0; const done = name => { n++; console.log("✓", name); };

process.env.LIVEKIT_URL = "wss://prueba.livekit.cloud";
process.env.LIVEKIT_API_KEY = "APIkeyDePrueba";
process.env.LIVEKIT_API_SECRET = "secret-de-prueba-solo-para-el-test";
delete process.env.LIVE_TEAM; delete process.env.LK_MAX_VIEWERS;
const handler = require("../api/lk-token.js");
const { uidOf, jwt } = require("../api/_lk.js");

const idTok = uid => `${Buffer.from("{}").toString("base64url")}.${Buffer.from(JSON.stringify({ user_id: uid })).toString("base64url")}.firma`;
const decode = t => JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString("utf8"));
const sigOk = t => { const [h, p, s] = t.split("."); return crypto.createHmac("sha256", process.env.LIVEKIT_API_SECRET).update(`${h}.${p}`).digest("base64url") === s; };

// jugadores por uid; viewers = lista de identidades que "hay" ya en la sala
let players = { UID_PEPE_001: "pepe", UID_CARLOS_01: "carlos" }, inRoom = [], lkDown = false, calls = [];
global.fetch = async (u, o = {}) => {
  calls.push(String(u));
  if (String(u).includes("/documents/players/")) {
    const uid = decodeURIComponent(String(u).split("/players/")[1]);
    if (!/^Bearer /.test((o.headers || {}).Authorization || "")) return { ok: false, status: 401 };
    return players[uid] ? { ok: true, status: 200, json: async () => ({ fields: { player: { stringValue: players[uid] } } }) } : { ok: false, status: 404 };
  }
  if (String(u).includes("/twirp/livekit.RoomService/ListParticipants")) {
    if (lkDown) throw new Error("caído");
    const adm = decode(o.headers.Authorization.replace("Bearer ", ""));
    assert.ok(adm.video.roomAdmin && adm.video.room, "el token de servidor debe ser de administración de esa sala");
    return { ok: true, status: 200, json: async () => ({ participants: inRoom.map(identity => ({ identity })) }) };
  }
  throw new Error("petición inesperada " + u);
};
const call = async (body, method = "POST") => {
  let code = 0, out; const res = { setHeader() {}, status(c) { code = c; return this; }, json(o) { out = o; return this; } };
  await handler({ method, body }, res); return { code, out };
};

(async () => {
  // utilidades
  assert.strictEqual(uidOf(idTok("UID_PEPE_001")), "UID_PEPE_001"); assert.strictEqual(uidOf("basura"), ""); assert.strictEqual(uidOf(idTok("../../x")), "");
  done("uid del idToken: lo válido pasa, lo raro se descarta");
  assert.ok(sigOk(jwt(process.env.LIVEKIT_API_SECRET, { a: 1 }))); done("el JWT lleva firma HMAC-SHA256 válida");

  assert.strictEqual((await call({}, "GET")).code, 405); done("solo POST");
  assert.strictEqual((await call({ idToken: idTok("UID_PEPE_001"), mid: "../etc" })).code, 400);
  assert.strictEqual((await call({ mid: "J9-marc-marcos" })).code, 400); done("partido o token mal formado: 400");
  assert.strictEqual((await call({ idToken: idTok("UID_DESCONOCIDO"), mid: "J9-marc-marcos" })).code, 403); done("quien no es jugador de la liga: 403");

  // Pepe emite
  let r = await call({ idToken: idTok("UID_PEPE_001"), mid: "J9-marc-marcos", role: "host" });
  assert.strictEqual(r.code, 200); let c = decode(r.out.token);
  assert.ok(sigOk(r.out.token)); assert.strictEqual(c.iss, "APIkeyDePrueba"); assert.strictEqual(c.sub, "host-pepe");
  assert.strictEqual(c.video.room, "tlc-J9-marc-marcos"); assert.strictEqual(c.video.canPublish, true); assert.strictEqual(r.out.url, "wss://prueba.livekit.cloud");
  assert.ok(c.exp - c.nbf > 3600 * 7); done("Pepe pide emitir: token firmado, sala del partido, puede publicar");

  // Carlos intenta emitir: ni con role host
  r = await call({ idToken: idTok("UID_CARLOS_01"), mid: "J9-marc-marcos", role: "host" });
  assert.strictEqual(r.code, 403); assert.strictEqual(r.out.error, "not host"); done("Carlos pide emitir: 403 (solo LIVE_TEAM)");

  // Carlos mira: token de solo lectura, identidad única
  r = await call({ idToken: idTok("UID_CARLOS_01"), mid: "J9-marc-marcos" }); c = decode(r.out.token);
  assert.strictEqual(r.code, 200); assert.strictEqual(c.video.canPublish, false); assert.strictEqual(c.video.canPublishData, false); assert.strictEqual(c.video.canSubscribe, true);
  assert.ok(/^v-carlos-[0-9a-f]{6}$/.test(c.sub));
  const r2 = await call({ idToken: idTok("UID_CARLOS_01"), mid: "J9-marc-marcos" });
  assert.notStrictEqual(decode(r2.out.token).sub, c.sub); done("espectador: solo mira, y cada conexión tiene identidad propia");

  // Pepe mirando (sin role host) tampoco publica
  r = await call({ idToken: idTok("UID_PEPE_001"), mid: "J9-marc-marcos" });
  assert.strictEqual(decode(r.out.token).video.canPublish, false); done("el emisor entrando como espectador no publica");

  // tope de espectadores
  inRoom = Array.from({ length: 15 }, (_, i) => `v-x-${i}`).concat("host-pepe");
  r = await call({ idToken: idTok("UID_CARLOS_01"), mid: "J9-marc-marcos" });
  assert.strictEqual(r.code, 429); assert.strictEqual(r.out.error, "full"); done("15 espectadores: el 16º recibe 429 (el emisor no cuenta)");
  r = await call({ idToken: idTok("UID_PEPE_001"), mid: "J9-marc-marcos", role: "host" });
  assert.strictEqual(r.code, 200); done("el tope no le impide emitir al host");
  process.env.LK_MAX_VIEWERS = "16"; assert.strictEqual((await call({ idToken: idTok("UID_CARLOS_01"), mid: "J9-marc-marcos" })).code, 200); done("LK_MAX_VIEWERS cambia el tope");
  delete process.env.LK_MAX_VIEWERS;
  lkDown = true; assert.strictEqual((await call({ idToken: idTok("UID_CARLOS_01"), mid: "J9-marc-marcos" })).code, 200); lkDown = false; done("si LiveKit no responde al contar, se deja mirar");

  // sin configuración: la app vuelve sola al directo de móvil a móvil
  const k = process.env.LIVEKIT_API_SECRET; delete process.env.LIVEKIT_API_SECRET;
  r = await call({ idToken: idTok("UID_PEPE_001"), mid: "J9-marc-marcos", role: "host" });
  assert.strictEqual(r.code, 503); assert.strictEqual(r.out.error, "nolk"); process.env.LIVEKIT_API_SECRET = k; done("sin variables de LiveKit: 503 «nolk»");

  // el secret no se escapa en ninguna respuesta
  r = await call({ idToken: idTok("UID_PEPE_001"), mid: "J9-marc-marcos", role: "host" });
  assert.ok(!JSON.stringify(r.out).includes(process.env.LIVEKIT_API_SECRET)); done("el secret no aparece en la respuesta");

  // LIVE_TEAM por variable
  process.env.LIVE_TEAM = "pepe, carlos";
  assert.strictEqual((await call({ idToken: idTok("UID_CARLOS_01"), mid: "J9-marc-marcos", role: "host" })).code, 200); delete process.env.LIVE_TEAM; done("LIVE_TEAM de Vercel amplía quién emite");

  console.log(`\n${n} pruebas OK`);
})().catch(e => { console.error("FALLA:", e.message); process.exit(1); });
