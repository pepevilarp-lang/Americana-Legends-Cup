/* =====================================================================
   TLC LIVE — retransmisión, Match Center y repeticiones (apagadas: REPLAYS)
   ---------------------------------------------------------------------
   · Vídeo: por LiveKit (SFU, plan gratuito sin tarjeta): el móvil que graba
     sube la imagen UNA vez y el servidor la reparte (api/lk-token.js da los
     tokens y limita espectadores). Si LiveKit no está disponible, vuelve al
     WebRTC de móvil a móvil de antes (hasta MAX_VIEWERS). Ver docs/TLC_LIVE.md.
   · Señalización: dentro del propio partido en Firestore (m.live), que solo
     leen los miembros de la liga. Una oferta y una respuesta por espectador.
   · Marcador y estadísticas: del marcador compartido (tlc-score.js).
   · Repeticiones: las crea el móvil que graba (ai-live.js); aquí se emiten
     y se reproducen. Los espectadores reciben la lista y piden las imágenes
     solo cuando ven una.
   ===================================================================== */
(function () {
  "use strict";
  const REPLAYS = !!(window.TLCScore && TLCScore.REPLAYS);   // interruptor único en tlc-score.js (primera versión: apagado)
  const MAX_VIEWERS = 6, FRESH = 75000, BEAT = 20000, STALE_OFFER = 60000;
  const SC = () => window.TLCScore;
  const now = () => Date.now();
  const rid = () => Math.random().toString(36).slice(2, 12);
  const liveOn = m => !!(m && m.live && m.live.on && now() - (m.live.beat || 0) < FRESH);
  const fmtDur = ms => { const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), mi = Math.floor(s / 60) % 60; return h ? `${h} h ${String(mi).padStart(2, "0")} min` : `${mi} min`; };
  const setLive = (mid, fn) => SC().patch(mid, cur => (cur.live ? { ...cur, live: fn(cur.live) } : null));

  /* ---------- Servidores para conectar (STUN; TURN si está configurado en /api/ice) ---------- */
  let ICE = null;
  let TURN = false;                                        // ¿hay servidor de relevo? sin él, entre datos móviles a menudo no conecta
  async function ice() {
    if (ICE) return ICE;
    ICE = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];
    try { const r = await fetch("/api/ice", { cache: "no-store" }); if (r.ok) { const j = await r.json(); if (j.iceServers && j.iceServers.length) ICE = j.iceServers; TURN = !!j.turn; } } catch (_) {}
    return ICE;
  }
  // SDP completo (sin «trickle»): una sola escritura por oferta y por respuesta
  function gathered(pc, ms = 3500) {
    return new Promise(res => {
      if (pc.iceGatheringState === "complete") return res();
      const t = setTimeout(res, ms);
      pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); res(); } });
    });
  }

  /* ---------- LiveKit (SFU): el móvil que graba sube el vídeo UNA vez y el servidor lo reparte ----------
     La librería (vendor/livekit-client.umd.js, 655 KB) solo se descarga al emitir o al entrar a ver un directo.
     Si algo falla (sin variables, sin red, tope de espectadores) la app vuelve sola al directo móvil a móvil de antes.
     live.sfu en el partido: "pending" (el emisor lo está preparando) · "off" (móvil a móvil) · nombre de la sala (LiveKit) */
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let LKP = null;
  function lkLib() {
    if (window.LivekitClient) return Promise.resolve(window.LivekitClient);
    return LKP || (LKP = new Promise((ok, ko) => {
      const s = document.createElement("script"); s.src = "vendor/livekit-client.umd.js";
      s.onload = () => (window.LivekitClient ? ok(window.LivekitClient) : (LKP = null, ko(new Error("librería sin cargar"))));
      s.onerror = () => { LKP = null; s.remove(); ko(new Error("no se pudo descargar la librería")); };
      document.head.appendChild(s);
    }));
  }
  async function lkToken(mid, role) {
    const u = window.firebase && firebase.auth && firebase.auth().currentUser;
    if (!u) throw Object.assign(new Error("sin sesión"), { kind: "auth" });
    const r = await fetch("/api/lk-token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: await u.getIdToken(), mid, role: role || "view" }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || "HTTP " + r.status), { kind: j.error || "http", status: r.status, max: j.max });
    return j;
  }
  const sfuRoom = L => (L && L.sfu && L.sfu !== "off" && L.sfu !== "pending" ? L.sfu : "");

  /* =================================================================
     EMISOR (el móvil que graba)
     ================================================================= */
  function host(mid, stream0, opts = {}) {
    if (!canCast()) return null;                          // última barrera: sin permiso no se emite aunque la pantalla lo deje abrir
    { const L0 = (getMatch(mid) || {}).live; if (L0 && L0.on && L0.host && L0.host !== (S && S.me) && now() - (L0.beat || 0) < 30000) { if (typeof toast === "function") toast("Ya está emitiendo " + nm(L0.host)); return null; } }   // no pisar una emisión en marcha
    let stream = stream0;                                 // se puede cambiar (cámara reanudada) sin cortar a los que miran
    const H = { mid, peers: {}, refused: new Set(), clips: [], started: now(), stopped: false, mode: "pending", state: "connecting", vtrack: stream0.getVideoTracks()[0] || null };   // mode: pending → sfu (LiveKit) o mesh (móvil a móvil)
    const m0 = getMatch(mid);
    SC().patch(mid, cur => ({ ...cur, live: { on: true, host: (S && S.me) || "", started: H.started, beat: now(), viewers: 0, offers: {}, answers: {}, thumb: "", sfu: "pending" } }));
    if (window.Push && Push.notify && m0) {
      try { Push.notify({ title: `🔴 TLC LIVE · ${nm(m0.a)} vs ${nm(m0.b)}`, body: "Se está jugando ahora. Toca para verlo en directo.", url: `./#live-${mid}`, tag: `live-${mid}` }); } catch (_) {}
    }
    const real = () => Object.values(H.peers);
    const count = () => (H.mode === "sfu" && H.room ? [...H.room.remoteParticipants.values()].filter(p => String(p.identity).startsWith("v-")).length : real().filter(p => p.ok).length);
    const report = () => { const n = count(); if (opts.onViewers) opts.onViewers(n); setLive(mid, L => ({ ...L, viewers: n, beat: now() })); };
    const forget = vid => setLive(mid, L => { const o = { ...(L.offers || {}) }, a = { ...(L.answers || {}) }; delete o[vid]; delete a[vid]; return { ...L, offers: o, answers: a }; });

    async function answer(vid, off) {
      if (real().length >= MAX_VIEWERS) { H.refused.add(vid); return setLive(mid, L => ({ ...L, answers: { ...(L.answers || {}), [vid]: "FULL" } })); }
      const pc = new RTCPeerConnection({ iceServers: await ice() }), P = H.peers[vid] = { pc, who: off.who || "", ok: false, dc: null, q: Promise.resolve(), at: now() };
      stream.getTracks().forEach(t => {
        const s = pc.addTrack(t, stream);
        if (t.kind === "video") { try { const p = s.getParameters(); p.encodings = [{ maxBitrate: 750000, scaleResolutionDownBy: opts.scale || 1, maxFramerate: 25 }]; s.setParameters(p).catch(() => {}); } catch (_) {} }
      });
      pc.ondatachannel = e => { P.dc = e.channel; P.dc.binaryType = "arraybuffer"; P.dc.onopen = () => sendIndex(P); P.dc.onmessage = ev => onMsg(P, ev); };
      pc.onconnectionstatechange = () => {
        const s = pc.connectionState;
        if (s === "connected" && !P.ok) { P.ok = true; report(); forget(vid); }
        if (s === "failed" || s === "closed") drop(vid);
        if (s === "disconnected") setTimeout(() => { if (pc.connectionState === "disconnected") drop(vid); }, 8000);
      };
      await pc.setRemoteDescription({ type: "offer", sdp: off.sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      await setLive(mid, L => ({ ...L, answers: { ...(L.answers || {}), [vid]: pc.localDescription.sdp } }));
    }
    function drop(vid) {
      const P = H.peers[vid]; if (!P) return; delete H.peers[vid];
      try { P.pc.close(); } catch (_) {}
      if (P.ok) report(); else forget(vid);
    }
    /* Repeticiones: primero la lista (sin imágenes); las imágenes, cuando el espectador las pide */
    const meta = c => { const { frames, ...rest } = c; return { ...rest, nf: frames.length }; };
    const sendJSON = (P, o) => { if (P.dc && P.dc.readyState === "open") P.dc.send(JSON.stringify(o)); };
    const sendIndex = P => sendJSON(P, { type: "index", clips: H.clips.map(meta) });
    function sendFrames(P, id) {
      const c = H.clips.find(x => x.id === id); if (!c) return;
      P.q = P.q.then(async () => {
        for (let k = 0; k < c.frames.length; k++) {
          if (!P.dc || P.dc.readyState !== "open") return;
          while (P.dc.bufferedAmount > 1 << 20) await new Promise(r => setTimeout(r, 60));
          const f = c.frames[k], buf = new Uint8Array(await f.b.arrayBuffer()), head = new TextEncoder().encode(JSON.stringify({ id, k, t: f.t, p: f.p || null }));
          const out = new Uint8Array(2 + head.length + buf.length); out[0] = head.length >> 8; out[1] = head.length & 255; out.set(head, 2); out.set(buf, 2 + head.length);
          P.dc.send(out.buffer);
        }
      }).catch(e => console.warn("repetición", e));
    }
    function onMsg(P, ev) { try { const j = JSON.parse(ev.data); if (j.type === "get") sendFrames(P, j.id); } catch (_) {} }

    H.poll = setInterval(() => {
      if (H.stopped || H.mode !== "mesh") return;                                     // en LiveKit (o mientras se decide) no se atienden ofertas de móvil a móvil
      const L = (Store.matches[mid] || {}).live || {}, offs = L.offers || {};
      for (const [vid, off] of Object.entries(offs)) {
        if (H.peers[vid] || H.refused.has(vid) || !off || !off.sdp) continue;
        if (now() - (off.at || 0) > STALE_OFFER) { forget(vid); continue; }            // oferta vieja: el espectador ya se fue
        answer(vid, off).catch(e => { console.warn("directo", e); drop(vid); });
      }
      // quien no llega a conectar en 40 s, fuera (libera la plaza)
      for (const [vid, P] of Object.entries(H.peers)) if (!P.ok && now() - P.at > 40000) drop(vid);
    }, 1000);
    H.beat = setInterval(() => {
      if (H.stopped) return;
      const th = opts.thumb ? opts.thumb() : "";
      setLive(mid, L => (L.on ? { ...L, beat: now(), viewers: count(), ...(th ? { thumb: th } : {}) } : L));
    }, BEAT);
    setTimeout(() => { const th = opts.thumb && opts.thumb(); if (th && !H.stopped) setLive(mid, L => ({ ...L, thumb: th })); }, 2500);

    H.addClip = c => { H.clips.push(c); while (H.clips.length > 40) H.clips.shift(); real().forEach(P => sendJSON(P, { type: "clip", clip: meta(c) })); };
    H.stop = () => {
      if (H.stopped) return; H.stopped = true; clearInterval(H.poll); clearInterval(H.beat);
      window.removeEventListener("online", H.onOnline);
      try { H.room && H.room.disconnect(); } catch (_) {} H.room = null;
      Object.keys(H.peers).forEach(vid => { const P = H.peers[vid]; delete H.peers[vid]; try { P.pc.close(); } catch (_) {} });
      setLive(mid, L => ({ ...L, on: false, ended: now(), viewers: 0, offers: {}, answers: {} }));
    };
    H.count = count;
    H.connecting = () => real().filter(p => !p.ok).length;
    // la cámara se paró (llamada, Siri…) y se ha vuelto a abrir: se cambia la imagen en cada espectador sin reconectar
    H.replace = ns => {
      stream = ns; H.vtrack = ns.getVideoTracks()[0] || H.vtrack;
      if (H.lkv && H.vtrack) H.lkv.replaceTrack(H.vtrack, true).catch(e => console.warn("directo", e));
      real().forEach(P => P.pc.getSenders().forEach(snd => {
        const kind = snd.track ? snd.track.kind : "video", t = ns.getTracks().find(x => x.kind === kind);
        if (t) snd.replaceTrack(t).catch(e => console.warn("directo", e));
      }));
    };
    /* ---- LiveKit: se sube una sola vez; con reconexión por estados (conectando → en directo → reconectando → esperando red) ---- */
    const setState = st => { if (H.state !== st) { H.state = st; if (opts.onState) opts.onState(st); } };
    const bitrate = (opts.scale || 1) > 1 ? 700000 : 1200000;
    async function publish(LK) {
      if (!H.vtrack) throw new Error("sin imagen");
      const go = videoCodec => H.room.localParticipant.publishTrack(H.vtrack, { name: "cam", source: LK.Track.Source.Camera, simulcast: true, videoCodec, videoEncoding: { maxBitrate: bitrate, maxFramerate: 25 } });
      let pub; try { pub = await go("h264"); } catch (e) { console.warn("directo: H.264 no disponible, pruebo VP8", e.message || e); pub = await go("vp8"); }   // H.264 gasta menos batería en iPhone
      H.lkv = pub.track;
    }
    function toMesh(why) {                                   // respaldo: el directo de antes (móvil a móvil, hasta MAX_VIEWERS)
      if (H.stopped || H.mode === "mesh") return;
      console.warn("directo: LiveKit no disponible, vuelvo a móvil a móvil —", why && (why.message || why));
      H.mode = "mesh"; H.lkv = null; try { H.room && H.room.disconnect(); } catch (_) {} H.room = null;
      setState("live");
      setLive(mid, L => ({ ...L, sfu: "off" }));
      if (typeof toast === "function") toast(`Servidor de vídeo no disponible: emito móvil a móvil (máx. ${MAX_VIEWERS} espectadores)`);
    }
    async function reconnectSFU(LK) {
      if (H.rc || H.stopped) return; H.rc = true; setState("reconnecting");
      for (let n = 1; !H.stopped && H.mode === "sfu"; n++) {
        if (n > 3) { H.rc = false; return toMesh("no reconecta"); }
        await sleep(Math.min(12000, 800 * 2 ** Math.min(n, 4)));
        if (H.stopped || H.mode !== "sfu") break;
        if (navigator.onLine === false) { setState("waitingForNetwork"); n--; continue; }
        try { const T = await lkToken(mid, "host"); await H.room.connect(T.url, T.token, { autoSubscribe: false }); await publish(LK); setState("live"); report(); break; }
        catch (e) { console.warn("directo: reconexión", n, e.message || e); }
      }
      H.rc = false;
    }
    (async () => {
      let T, LK;
      try { T = await lkToken(mid, "host"); LK = await lkLib(); } catch (e) { return toMesh(e); }
      if (H.stopped) return;
      try {
        const room = H.room = new LK.Room({ adaptiveStream: false, dynacast: true });
        const RE = LK.RoomEvent;
        room.on(RE.ParticipantConnected, report).on(RE.ParticipantDisconnected, report);
        room.on(RE.Reconnecting, () => setState("reconnecting")).on(RE.Reconnected, () => { setState("live"); report(); });
        room.on(RE.Disconnected, () => { if (!H.stopped && H.mode === "sfu" && H.room === room) reconnectSFU(LK); });
        await room.connect(T.url, T.token, { autoSubscribe: false });
        await publish(LK);
      } catch (e) { return toMesh(e); }
      if (H.stopped) { try { H.room && H.room.disconnect(); } catch (_) {} return; }
      H.mode = "sfu"; setState("live");
      Object.keys(H.peers).forEach(vid => { const P = H.peers[vid]; delete H.peers[vid]; try { P.pc.close(); } catch (_) {} });   // los que ya se habían colado por móvil a móvil reconectan por el servidor
      await setLive(mid, L => ({ ...L, sfu: T.room, offers: {}, answers: {} }));
      H.onOnline = () => { if (H.mode === "sfu" && H.room && H.room.state === "disconnected") reconnectSFU(LK); };
      window.addEventListener("online", H.onOnline);
    })();
    return H;
  }

  /* Buen punto = merece repetición sola: lo marca el móvil que graba (largo, muchos golpes o un punto decisivo) */
  const goodPoint = c => !!c && (c.good != null ? c.good : c.dur >= 8000);
  /* =================================================================
     REPETICIÓN (la misma en el móvil que graba y en los espectadores)
     clip: {id, n, w, a, b, score, dur, frames:[{t, b(Blob), p:[x,y]|null}], bounces:[[x,y,k]], track, best, w0, h0}
     ================================================================= */
  function playClip(box, clip, o = {}) {
    if (box._rp) box._rp.close(true);
    const rp = { stopped: false, speed: o.speed || (clip.dur >= 8000 ? 0.6 : 1), track: !!o.track && !!clip.track };
    rp.close = silent => { if (rp.stopped) return; rp.stopped = true; if (box._rp === rp) { box._rp = null; box.hidden = true; box.innerHTML = ""; } if (!silent && o.onEnd) o.onEnd(); };
    rp.stop = () => rp.close();
    box._rp = rp;
    const W = clip.w0 || 426, Hh = clip.h0 || 240, winner = clip.w ? clip[clip.w] : null;
    box.hidden = false;
    box.innerHTML = `<div class="rp">
      <canvas width="${W}" height="${Hh}"></canvas>
      <div class="rp-top"><span class="rp-k">TLC · Repetición</span>${clip.best ? `<span class="rp-best">★ Punto del partido</span>` : clip.tag ? `<span class="rp-best">${esc(clip.tag)}</span>` : ""}${rp.speed < 1 ? `<span class="rp-sp">Cámara lenta</span>` : ""}</div>
      <button class="rp-x" aria-label="Cerrar repetición">×</button>
      <div class="rp-lower">${winner ? `<img src="${IMG(winner)}" alt="">` : ""}<div><small>Punto ${clip.n}${clip.dur ? ` · ${Math.round(clip.dur / 1000)} s` : ""}</small><b>${winner ? "Punto para " + esc(nm(winner)) : "Jugada"}</b><span>${esc(clip.score || "")}</span></div></div>
      <div class="rp-bar"><i></i></div>
      ${o.intro === false ? "" : `<div class="rp-intro"><div><b>TLC</b><span>Repetición</span>${clip.tag ? `<em>${esc(clip.tag)}</em>` : ""}</div></div>`}
      <div class="rp-ctl"><button data-rp="speed">${rp.speed < 1 ? "Velocidad normal" : "Cámara lenta"}</button>${clip.track ? `<button data-rp="track" aria-pressed="${rp.track}">Trayectoria</button>` : ""}<button data-rp="again">↺ Otra vez</button></div>
    </div>`;
    const g = box.querySelector("canvas").getContext("2d"), bar = box.querySelector(".rp-bar i");
    box.querySelector(".rp-x").onclick = () => rp.close();
    box.querySelector(".rp-ctl").onclick = e => {
      const b = e.target.closest("[data-rp]"); if (!b) return;
      const k = b.dataset.rp;
      playClip(box, clip, { ...o, intro: false, speed: k === "speed" ? (rp.speed < 1 ? 1 : 0.5) : rp.speed, track: k === "track" ? !rp.track : rp.track });
    };
    (async () => {
      const fr = clip.frames, trail = [];
      if (o.intro !== false) await new Promise(r => setTimeout(r, 1500));   // la entrada tapa el primer fotograma mientras se anima
      for (let k = 0; k < fr.length && !rp.stopped; k++) {
        const f = fr[k];
        if (f.b) { try { const bmp = await createImageBitmap(f.b); if (rp.stopped) break; g.drawImage(bmp, 0, 0, W, Hh); if (bmp.close) bmp.close(); } catch (_) {} }
        // trayectoria solo con posiciones realmente detectadas en esos fotogramas: nunca se inventa
        if (rp.track) {
          if (f.p) trail.push(f.p); if (trail.length > 14) trail.shift();
          if (trail.length > 1) { g.strokeStyle = "#E3FF3B"; g.lineWidth = 2.5; g.lineCap = "round"; g.beginPath(); trail.forEach(([x, y], j) => (j ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); }
          (clip.bounces || []).forEach(([x, y, kk]) => { if (k >= kk) { g.strokeStyle = "#5BFF7A"; g.lineWidth = 2; g.beginPath(); g.ellipse(x, y, 9, 4, 0, 0, 7); g.stroke(); } });
        }
        bar.style.width = `${((k + 1) / fr.length) * 100}%`;
        const dt = k + 1 < fr.length ? fr[k + 1].t - fr[k].t : 80;
        await new Promise(r => setTimeout(r, Math.min(300, Math.max(16, dt / rp.speed))));
      }
      if (!rp.stopped) setTimeout(() => rp.close(), 900);
    })();
    return rp;
  }

  /* =================================================================
     MATCH CENTER (espectadores)
     ================================================================= */
  let MC = null;
  /* Sobre el vídeo solo un marcador pequeño, como en la tele: el resto va debajo y no tapa el partido */
  function overlayHTML(m) {
    if (!(m.ai && m.ai.st)) return `<div class="mc-bug"><div class="mc-bug-r"><b>${esc(scoreText(m)) || "0-0"}</b></div></div>`;
    const st = m.ai.st, L = TLCRules.label(st), sets = TLCRules.toSets(st), srv = TLCRules.server(st), short = id => esc(String(nm(id)).split(" ")[0]);
    return `<div class="mc-bug">${["a", "b"].map(sd => `<div class="mc-bug-r" style="--c:${col(m[sd])}"><b>${short(m[sd])}</b><i class="${srv === sd && !st.done ? "on" : ""}"></i>`
      + sets.map((x, k) => `<span class="${k === sets.length - 1 && !st.done ? "cur" : ""}">${x[sd]}</span>`).join("") + (st.done ? "" : `<em>${L[sd]}</em>`) + `</div>`).join("")}</div>`;
  }
  function openCenter(mid, tab = "live") {
    closeCenter();
    const m = getMatch(mid); if (!m || !m.a || !m.b) return;
    const el = document.createElement("div"); el.id = "tlc-mc"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "TLC LIVE");
    document.body.appendChild(el); document.body.classList.add("mc-on");
    if (!REPLAYS && tab === "replays") tab = "live";
    MC = { mid, el, tab, clips: {}, order: [], vid: null, pc: null, dc: null, tries: 0, status: "idle", keys: {} };
    el.innerHTML = `<div class="mc">
      <header class="mc-top"><button class="mc-back" data-mc="close" aria-label="Cerrar">‹</button><div class="mc-brand"><b>TLC</b> LIVE</div><span class="mc-state"></span><span class="mc-view"></span><span class="mc-time"></span></header>
      <div class="mc-stage"><video class="mc-video" playsinline autoplay muted></video><div class="mc-novid"></div><div class="mc-ovl"></div><div class="mc-rp" hidden></div>
        <div class="mc-conn" hidden></div><button class="mc-fs" data-mc="fs" aria-label="Pantalla completa">⤢</button></div>
      <nav class="mc-tabs">${[["live", "Live"], ["stats", "Estadísticas"], ...(REPLAYS ? [["replays", "Repeticiones"]] : []), ["info", "Información"]].map(([k, l]) => `<button data-mc-tab="${k}" aria-pressed="${k === tab}">${l}</button>`).join("")}</nav>
      <div class="mc-body"></div></div>`;
    paint(); connect();
    MC.tick = setInterval(paint, 700);
    try { history.replaceState(null, "", "#live-" + mid); } catch (_) {}
  }
  function closeCenter() {
    if (!MC) return;
    clearInterval(MC.tick); clearTimeout(MC.retryT); clearInterval(MC.wait); hangup();
    MC.el.remove(); document.body.classList.remove("mc-on"); MC = null;
    try { if (location.hash.startsWith("#live-")) history.replaceState(null, "", "#hoy"); } catch (_) {}
  }
  // solo se repinta lo que ha cambiado (si no, las animaciones del marcador se repetirían cada segundo)
  function put(sel, key, fn) { if (MC.keys[sel] === key) return; MC.keys[sel] = key; const el = MC.el.querySelector(sel); if (el) el.innerHTML = fn(); }
  function paint() {
    if (!MC) return;
    const m = getMatch(MC.mid), L = m.live || {}, on = liveOn(m), $ = s => MC.el.querySelector(s), rev = m.ai ? m.ai.rev : 0, done = !!result(m);
    put(".mc-state", `${on}|${done}|${m.status}`, () => on ? `<span class="livedot"></span>EN DIRECTO` : done ? "FINALIZADO" : m.status === "live" ? `<span class="livedot"></span>MARCADOR EN DIRECTO` : "SIN EMISIÓN");
    $(".mc-view").textContent = on ? `👁 ${L.viewers || 0}` : "";
    $(".mc-time").textContent = on && L.started ? fmtDur(now() - L.started) : "";
    put(".mc-ovl", `${rev}|${m.status}`, () => overlayHTML(m));
    put(".mc-novid", `${on}|${done}|${m.status}|${MC.status}`, () => `<div><b>${esc(nm(m.a))} <em>vs</em> ${esc(nm(m.b))}</b><span>${done ? "Partido terminado" : on ? (PHASE[MC.status] || PHASE.connecting) + (["noanswer", "blocked", "lost"].includes(MC.status) ? `<button class="mc-retry" data-mc="retry">Reintentar ahora</button>` : "") : m.status === "live" ? "Sin cámara: marcador en directo" : "Aún no ha empezado la emisión"}</span></div>`);
    $(".mc-novid").hidden = on && MC.status === "connected";
    const cap = MC.max || MAX_VIEWERS, conn = { full: `Directo lleno (${cap}/${cap}). Lo vuelvo a intentar en un momento.` }[MC.status] || "";
    // si el emisor cambia de servidor a móvil a móvil (o al revés), el espectador cambia con él
    if (on && MC.status !== "off" && MC.status !== "paused") { const sr = sfuRoom(L); if ((MC.room && !sr && L.sfu === "off") || (MC.pc && sr)) { hangup(); MC.status = "connecting"; setTimeout(connect, 0); } }
    $(".mc-conn").textContent = conn; $(".mc-conn").hidden = !on || !conn;
    const body = { live: liveTab, stats: () => (window.TLCStats ? TLCStats.html(m, m.ai) : ""), replays: replaysTab, info: infoTab }[MC.tab];
    put(".mc-body", `${MC.tab}|${rev}|${MC.order.length}|${on}|${done}|${MC.v || 0}`, () => body(m));
    if (on && MC.status === "off") connect();
  }
  function liveTab(m) {
    const has = m.ai && m.ai.st, recent = !REPLAYS ? [] : MC.order.slice(-3).reverse().map(id => MC.clips[id]).filter(Boolean);
    return `<div class="mc-big">${has ? `<div class="lv mc-lv" data-mid="${m.id}">${SC().panelHTML(m, { lean: true })}</div>` : overlayHTML(m)}${SC().refBar ? SC().refBar(m, MC.mid) : ""}</div>
      ${recent.length ? `<h4 class="mc-h">Últimas jugadas</h4><div class="mc-clips">${recent.map(clipCard).join("")}</div>` : ""}
      ${has && window.TLCStats ? `<h4 class="mc-h">Así va</h4>${TLCStats.momentum(m, m.ai) || `<p class="vz-empty">El gráfico aparece con los primeros puntos.</p>`}` : ""}`;
  }
  function clipCard(c) {
    const w = c.w ? c[c.w] : null;
    return `<button class="mc-clip" data-mc-clip="${c.id}" style="--c:${w ? col(w) : "#E3FF3B"}">${c.thumb ? `<img src="${c.thumb}" alt="">` : `<span class="mc-clip-ph">▶</span>`}
      ${c.best ? `<em class="best">★ Punto del partido</em>` : ""}<div><small>Punto ${c.n} · ${Math.round(c.dur / 1000)} s</small><b>${w ? esc(nm(w)) : "Jugada"}</b><span>${esc(c.score || "")}</span></div></button>`;
  }
  function replaysTab(m) {
    const list = MC.order.map(id => MC.clips[id]).filter(Boolean);
    if (!list.length) return `<p class="vz-empty">${liveOn(m) ? "Las repeticiones aparecen aquí al acabar cada punto." : "Las repeticiones solo existen mientras el móvil que graba está emitiendo."}</p>`;
    return `<div class="mc-clips grid">${list.slice().reverse().map(clipCard).join("")}</div><p class="vz-src">Se guardan en el móvil que graba mientras dura la emisión.</p>`;
  }
  function infoTab(m) {
    const L = m.live || {}, stt = standings().byId;
    const card = id => `<div class="mc-pl" style="--c:${col(id)}"><img src="${IMG(id)}" alt=""><b>${esc(nm(id))}</b><span>${stt[id] ? `${stt[id].pos}º · ${stt[id].pts} pts` : ""}</span></div>`;
    return `<div class="mc-pls">${card(m.a)}<span class="mc-vs">VS</span>${card(m.b)}</div>
      <dl class="mc-dl"><dt>Competición</dt><dd>Legends Cup · ${m.playoff ? esc(PO_LABEL[m.id] || "Playoff") : "Jornada " + m.j} · individuales</dd>
      ${m.date ? `<dt>Día</dt><dd>${esc(fmtDay(m.date))}${m.time ? " · " + esc(m.time) : ""}</dd>` : ""}${m.court ? `<dt>Pista</dt><dd>${esc(m.court)}</dd>` : ""}
      ${L.host ? `<dt>Emite</dt><dd>${esc(nm(L.host))}</dd>` : ""}${SC().refName && SC().refName(m) ? `<dt>Árbitro</dt><dd>${esc(SC().refName(m))}</dd>` : ""}${L.started ? `<dt>Empezó</dt><dd>${new Date(L.started).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}</dd>` : ""}
      <dt>Quién puede verlo</dt><dd>Solo los jugadores de la liga con su cuenta. ${sfuRoom(L) ? "El vídeo pasa por un servidor de vídeo en Frankfurt (LiveKit) que lo reparte a cada espectador; no se graba ni se guarda." : "El vídeo va directo del móvil que graba al tuyo y no se guarda en ningún servidor."}</dd></dl>`;
  }

  /* ---------- Conexión del espectador ----------
     Fases que ve el espectador (en vez de «Conectando…» para siempre) */
  const PHASE = {
    connecting: "Preparando la conexión…",
    asked: "Avisando al móvil que graba…",
    noanswer: "El móvil que graba no responde. Que tenga la app abierta con la pantalla encendida. Lo sigo intentando…",
    answered: "Conectando el vídeo…",
    blocked: "Vuestras redes no dejan conectar los móviles directamente (pasa a menudo con datos móviles). Probad con el wifi del club. Lo sigo intentando…",
    lost: "Se ha perdido la señal. Reconectando…",
    full: "Directo lleno. Lo vuelvo a intentar en un momento.",
    paused: "Pausado para no gastar datos. Vuelve a la app y sigue solo.",
  };
  function hangup() { if (!MC) return; clearInterval(MC.wait); clearTimeout(MC.hideT); try { MC.pc && MC.pc.close(); } catch (_) {} MC.pc = null; MC.dc = null; const rm = MC.room; MC.room = null; try { rm && rm.disconnect(); } catch (_) {} }
  /* Espectador por LiveKit: el servidor reparte el vídeo; la calidad se adapta sola al tamaño de la pantalla */
  async function connectSFU(mid) {
    const mine = MC, cid = MC.cid = rid();
    hangup(); if (MC.status !== "lost") MC.status = "connecting"; paint();
    const alive = () => MC === mine && MC.cid === cid;
    let T, LK;
    try { T = await lkToken(mid); LK = await lkLib(); }
    catch (e) {
      if (!alive()) return;
      if (e.kind === "full") { MC.status = "full"; MC.max = e.max; paint(); clearTimeout(MC.retryT); MC.retryT = setTimeout(connect, 20000); return; }
      console.warn("directo", e.message || e); return retry();
    }
    if (!alive()) return;
    const room = MC.room = new LK.Room({ adaptiveStream: true, dynacast: true }), RE = LK.RoomEvent;
    room.on(RE.TrackSubscribed, track => {
      if (!alive() || track.kind !== "video") return;
      const v = MC.el.querySelector(".mc-video"); if (v) { track.attach(v); v.play().catch(() => {}); }
      MC.status = "connected"; MC.tries = 0; paint();
    });
    room.on(RE.TrackUnsubscribed, track => { if (alive() && track.kind === "video") { MC.status = "answered"; paint(); } });   // el emisor se ha reconectado: vuelve en unos segundos
    room.on(RE.Reconnecting, () => { if (alive()) { MC.status = "lost"; paint(); } });
    room.on(RE.Reconnected, () => { if (alive() && MC.status === "lost") { MC.status = "answered"; paint(); } });
    room.on(RE.Disconnected, () => { if (alive() && MC.room === room) { MC.room = null; MC.status = "lost"; paint(); retry("lost"); } });
    try { await room.connect(T.url, T.token, { autoSubscribe: true }); }
    catch (e) { if (alive()) { console.warn("directo", e.message || e); try { room.disconnect(); } catch (_) {} MC.room = null; retry("lost"); } return; }
    if (!alive()) { try { room.disconnect(); } catch (_) {} return; }
    if (MC.status !== "connected") { MC.status = "answered"; paint(); }
  }
  async function connect() {
    if (!MC) return;
    const mid = MC.mid;
    if (!liveOn(getMatch(mid))) { MC.status = "off"; return; }
    { // ¿el emisor usa el servidor de vídeo (LiveKit) o va móvil a móvil? «pending» = lo está decidiendo (se espera un momento)
      const L = getMatch(mid).live || {};
      if (L.sfu === "pending") { MC.pend0 = MC.pend0 || now(); if (now() - MC.pend0 < 12000) { hangup(); MC.status = "connecting"; paint(); clearTimeout(MC.retryT); MC.retryT = setTimeout(connect, 900); return; } }
      MC.pend0 = 0;
      if (sfuRoom(L)) return connectSFU(mid);
    }
    hangup(); if (!["noanswer", "blocked", "lost"].includes(MC.status)) MC.status = "connecting"; const vid = MC.vid = rid();
    try {
      const pc = MC.pc = new RTCPeerConnection({ iceServers: await ice() });
      pc.addTransceiver("video", { direction: "recvonly" });
      const dc = MC.dc = pc.createDataChannel("tlc"); dc.binaryType = "arraybuffer"; dc.onmessage = onData;
      pc.ontrack = e => { const v = MC && MC.el.querySelector(".mc-video"); if (v) { v.srcObject = e.streams[0] || new MediaStream([e.track]); v.play().catch(() => {}); } };
      pc.onconnectionstatechange = () => {
        if (!MC || MC.pc !== pc) return;
        const s = pc.connectionState;
        if (s === "connected") { MC.status = "connected"; MC.tries = 0; paint(); }
        if (s === "failed" || s === "disconnected") { MC.status = s === "failed" && MC.status === "answered" ? "blocked" : "lost"; paint(); clearTimeout(MC.retryT); MC.retryT = setTimeout(() => { if (MC && MC.pc === pc && pc.connectionState !== "connected") retry(); }, s === "failed" ? 500 : 5000); }
      };
      await pc.setLocalDescription(await pc.createOffer());
      await gathered(pc);
      if (!MC || MC.pc !== pc) return;
      await setLive(mid, L => (L.on ? { ...L, offers: { ...(L.offers || {}), [vid]: { sdp: pc.localDescription.sdp, who: (S && S.me) || "", at: now() } } } : L));
      const t0 = now(); if (MC.status === "connecting") MC.status = "asked"; paint();
      MC.wait = setInterval(async () => {
        if (!MC || MC.pc !== pc) return;
        const ans = (((Store.matches[mid] || {}).live || {}).answers || {})[vid];
        if (ans === "FULL") { clearInterval(MC.wait); MC.status = "full"; paint(); MC.retryT = setTimeout(retry, 30000); return; }
        if (ans) {
          clearInterval(MC.wait); MC.status = "answered"; paint();
          try { await pc.setRemoteDescription({ type: "answer", sdp: ans }); } catch (e) { console.warn(e); return retry(); }
          // respondió pero en 15 s no hay vídeo: la red no deja pasar (sin servidor de relevo)
          MC.retryT = setTimeout(() => { if (MC && MC.pc === pc && pc.connectionState !== "connected") { MC.status = "blocked"; paint(); retry("blocked"); } }, 15000);
          return;
        }
        if (now() - t0 > 10000 && MC.status !== "noanswer") { MC.status = "noanswer"; paint(); }
        if (now() - t0 > 25000) { clearInterval(MC.wait); retry("noanswer"); }
      }, 900);
    } catch (e) { console.warn("directo", e); retry(); }
  }
  function retry(why) {
    if (!MC) return; MC.tries++;
    if (!liveOn(getMatch(MC.mid))) { MC.status = "off"; hangup(); paint(); return; }
    if (MC.status !== "full") MC.status = why || (MC.status === "blocked" || MC.status === "noanswer" ? MC.status : "lost");
    paint(); clearTimeout(MC.retryT); MC.retryT = setTimeout(connect, Math.min(15000, 1500 * MC.tries));
  }
  function onData(ev) {
    if (!MC) return;
    if (typeof ev.data === "string") {
      let j; try { j = JSON.parse(ev.data); } catch (_) { return; }
      if (!REPLAYS && (j.type === "index" || j.type === "clip")) return;   // un móvil con la versión anterior aún las enviaría
      if (j.type === "index") j.clips.forEach(addClip);
      if (j.type === "clip") { addClip(j.clip); if (goodPoint(j.clip) && MC.tab === "live") watchClip(j.clip.id); }
      return;
    }
    const u = new Uint8Array(ev.data), hl = (u[0] << 8) | u[1], head = JSON.parse(new TextDecoder().decode(u.slice(2, 2 + hl)));
    const c = MC.clips[head.id]; if (!c || !c.waiting) return;
    c.frames[head.k] = { t: head.t, p: head.p, b: new Blob([u.slice(2 + hl)], { type: "image/jpeg" }) };
    if (++c.got === c.nf) { c.waiting = false; play(c); }
  }
  function addClip(c) {
    if (MC.clips[c.id]) return;
    MC.clips[c.id] = { ...c, frames: [], got: 0 }; MC.order.push(c.id);
    const all = MC.order.map(id => MC.clips[id]), best = all.reduce((x, y) => (y.dur > x.dur ? y : x), all[0]);
    all.forEach(x => (x.best = x === best && x.dur >= 6000));
  }
  function watchClip(id) {
    const c = MC.clips[id]; if (!c) return;
    if (c.got >= c.nf && c.frames.length) return play(c);
    if (!MC.dc || MC.dc.readyState !== "open") return toast("Sin conexión con la cámara");
    c.waiting = true; c.got = 0; c.frames = new Array(c.nf);
    MC.dc.send(JSON.stringify({ type: "get", id }));
  }
  function play(c) { playClip(MC.el.querySelector(".mc-rp"), { ...c, frames: c.frames.filter(Boolean) }); MC.el.querySelector(".mc-stage").scrollIntoView({ block: "nearest", behavior: "smooth" }); }

  // app oculta más de 30 s: se corta el vídeo (cada minuto conectado gasta del plan gratuito) y se reanuda al volver
  document.addEventListener("visibilitychange", () => {
    if (!MC) return;
    if (document.hidden) { clearTimeout(MC.hideT); MC.hideT = setTimeout(() => { if (MC && document.hidden && MC.status === "connected") { hangup(); MC.status = "paused"; paint(); } }, 30000); }
    else { clearTimeout(MC.hideT); if (MC.status === "paused") { MC.status = "connecting"; MC.tries = 0; paint(); connect(); } }
  });

  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-mc],[data-mc-tab],[data-mc-clip],[data-tlc-watch],[data-tlc-cast]"); if (!t) return;
    if (t.dataset.tlcWatch) { e.preventDefault(); if (typeof closeModal === "function") closeModal(); return openCenter(t.dataset.tlcWatch); }
    if (t.dataset.tlcCast) { e.preventDefault(); if (typeof closeModal === "function") closeModal(); return window.TLCAiLive && TLCAiLive.open(t.dataset.tlcCast, { ai: false }); }
    if (!MC) return;
    if (t.dataset.mcTab) { MC.tab = t.dataset.mcTab; MC.el.querySelectorAll("[data-mc-tab]").forEach(b => b.setAttribute("aria-pressed", b === t)); return paint(); }
    if (t.dataset.mcClip) return watchClip(t.dataset.mcClip);
    if (t.dataset.mc === "close") return closeCenter();
    if (t.dataset.mc === "retry") { MC.tries = 0; MC.status = "connecting"; clearTimeout(MC.retryT); paint(); return connect(); }
    if (t.dataset.mc === "fs") {
      const st = MC.el.querySelector(".mc-stage"), v = MC.el.querySelector(".mc-video");
      if (document.fullscreenElement) return document.exitFullscreen();
      if (st.requestFullscreen) st.requestFullscreen().catch(() => v.webkitEnterFullscreen && v.webkitEnterFullscreen());
      else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
    }
  });

  /* ---------- Inicio: TLC LIVE NOW ---------- */
  function nowHTML(list) {
    if (!list.length) return "";
    return `<section class="ln"><div class="ln-head"><span class="livedot"></span><b>TLC LIVE</b><span>NOW</span></div><div class="ln-list">${list.map(m => {
      const L = m.live || {}, on = liveOn(m), st = m.ai && m.ai.st, lbl = st && !st.done ? TLCRules.label(st) : null;
      return `<article class="ln-card" style="--ca:${col(m.a)};--cb:${col(m.b)}">
        <div class="ln-media">${on && L.thumb ? `<img class="ln-thumb" src="${L.thumb}" alt="">` : `<div class="ln-faces"><img src="${BODY(m.a)}" alt=""><img src="${BODY(m.b)}" alt=""></div>`}
          <span class="ln-badge">${on ? `<span class="livedot"></span>EN DIRECTO` : "MARCADOR EN DIRECTO"}</span>${on ? `<span class="ln-eye">👁 ${L.viewers || 0} · ${fmtDur(now() - (L.started || now()))}</span>` : ""}</div>
        <div class="ln-score">${["a", "b"].map(sd => `<div><img src="${IMG(m[sd])}" alt=""><b>${esc(nm(m[sd]))}</b><span class="num">${(m.sets && m.sets.length ? m.sets : [{ a: 0, b: 0 }]).map(s => s[sd]).join(" ")}</span>${lbl ? `<i>${lbl[sd]}</i>` : ""}</div>`).join("")}</div>
        <button class="btn ball ln-go" ${on ? `data-tlc-watch="${m.id}"` : `data-open-match="${m.id}"`}>${on ? "▶ Entrar a verlo" : "Ver marcador"}</button></article>`;
    }).join("")}</div></section>`;
  }

  // equipo del directo: solo quien esté en LIGA_CONFIG.LIVE_TEAM (retransmitir, Marcador IA, jugadores y mapa de calor)
  const canCast = () => typeof S !== "undefined" && !!S.me && ((window.LIGA_CONFIG || {}).LIVE_TEAM || []).includes(S.me);   // solo LIVE_TEAM: ser organizador NO basta
  /* ---------- Ficha del partido: ver en directo / retransmitir ---------- */
  if (SC()) SC().sheet((m, id) => {
    if (liveOn(m)) return `<button class="btn ball mc-cta" data-tlc-watch="${id}"><span class="livedot"></span> Ver en directo · TLC LIVE${m.live.viewers ? ` · 👁 ${m.live.viewers}` : ""}</button>`;
    // retransmite el equipo del directo (decisión de Pepe); los demás lo ven en directo
    if (!result(m) && S && S.me && canCast() && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) return `<button class="btn ghost mc-cta" data-tlc-cast="${id}">📡 Retransmitir el partido en directo</button>`;
    return "";
  });

  // Aviso del directo (#live-<partido>): abrir el Match Center en cuanto haya datos
  function fromHash() {
    const h = location.hash; if (!h.startsWith("#live-")) return;
    const mid = decodeURIComponent(h.slice(6)); let n = 0;
    const t = setInterval(() => { n++; const m = typeof getMatch === "function" && getMatch(mid); if ((m && m.a && (Store.first || Store.local)) || n > 40) { clearInterval(t); if (m && m.a && (!MC || MC.mid !== mid)) openCenter(mid); } }, 500);
  }
  window.addEventListener("hashchange", fromHash); fromHash();

  window.TLCLive = { host, canCast, relay: async () => { await ice(); return TURN; }, playClip, nowHTML, openCenter, closeCenter, liveOn, goodPoint, MAX_VIEWERS, refresh: () => { if (MC) { MC.v = (MC.v || 0) + 1; paint(); } } };
})();
