/* =====================================================================
   TLC LIVE — retransmisión del partido, Match Center y repeticiones
   ---------------------------------------------------------------------
   · Vídeo: WebRTC de móvil a móvil. El móvil que graba envía la imagen
     directamente a cada espectador (hasta MAX_VIEWERS). Sin servidor de
     vídeo: gratis. Para más espectadores haría falta un SFU (Cloudflare
     Realtime) — ver docs/TLC_LIVE.md.
   · Señalización: dentro del propio partido en Firestore (m.live), que
     solo pueden leer los miembros de la liga. Sin servidores nuevos.
   · Marcador y estadísticas: del marcador compartido (m.ai), no del vídeo.
   · Repeticiones: el móvil que graba guarda los últimos segundos y crea
     un clip por punto. Los espectadores reciben el resumen y piden las
     imágenes por el canal de datos solo cuando las ven.
   ===================================================================== */
(function () {
  const MAX_VIEWERS = 6, FRESH = 75000, BEAT = 20000;
  const SC = () => window.TLCScore;
  const now = () => Date.now();
  const rid = () => Math.random().toString(36).slice(2, 12);
  const isAdm = () => { try { return !!(typeof Store !== "undefined" && Store.isAdmin); } catch (_) { return false; } };
  const plays = m => !!(typeof S !== "undefined" && S.me && m && (S.me === m.a || S.me === m.b));
  const liveOn = m => !!(m && m.live && m.live.on && now() - (m.live.beat || 0) < FRESH);
  const fmtDur = ms => { const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), mi = Math.floor(s / 60) % 60; return h ? `${h} h ${String(mi).padStart(2, "0")} min` : `${mi} min`; };

  /* ---------- Servidores para conectar (STUN; TURN si está configurado en /api/ice) ---------- */
  let ICE = null;
  async function ice() {
    if (ICE) return ICE;
    ICE = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];
    try { const r = await fetch("/api/ice", { cache: "no-store" }); if (r.ok) { const j = await r.json(); if (j.iceServers && j.iceServers.length) ICE = j.iceServers; } } catch (_) {}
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
  const patch = (mid, fn) => SC().patch(mid, fn);

  /* =================================================================
     EMISOR (el móvil que graba)
     ================================================================= */
  function host(mid, stream, opts = {}) {
    const H = { mid, peers: {}, clips: [], started: now(), stopped: false, onViewers: opts.onViewers || (() => {}) };
    const m0 = getMatch(mid);
    patch(mid, cur => ({ ...cur, live: { on: true, host: (S && S.me) || "", started: H.started, beat: now(), viewers: 0, offers: {}, answers: {}, thumb: "" } }));
    if (window.Push && Push.notify && m0) {
      try { Push.notify({ title: `🔴 TLC LIVE · ${nm(m0.a)} vs ${nm(m0.b)}`, body: "Se está jugando ahora. Toca para verlo en directo.", url: `./#live-${mid}`, tag: `live-${mid}` }); } catch (_) {}
    }
    const count = () => Object.values(H.peers).filter(p => p.ok).length;
    const setViewers = () => { const n = count(); H.onViewers(n); patch(mid, cur => cur.live ? { ...cur, live: { ...cur.live, viewers: n, beat: now() } } : null); };

    async function answer(vid, off) {
      if (Object.keys(H.peers).length >= MAX_VIEWERS) {
        H.peers[vid] = { full: true }; return patch(mid, cur => cur.live ? { ...cur, live: { ...cur.live, answers: { ...(cur.live.answers || {}), [vid]: "FULL" } } } : null);
      }
      const pc = new RTCPeerConnection({ iceServers: await ice() }), P = H.peers[vid] = { pc, who: off.who || "", ok: false, dc: null, q: Promise.resolve() };
      stream.getTracks().forEach(t => {
        const s = pc.addTrack(t, stream);
        if (t.kind === "video") { try { const p = s.getParameters(); p.encodings = [{ maxBitrate: 750000, scaleResolutionDownBy: opts.scale || 1, maxFramerate: 25 }]; s.setParameters(p).catch(() => {}); } catch (_) {} }
      });
      pc.ondatachannel = e => { P.dc = e.channel; P.dc.binaryType = "arraybuffer"; P.dc.onopen = () => sendIndex(P); P.dc.onmessage = ev => onMsg(P, ev); };
      pc.onconnectionstatechange = () => {
        const s = pc.connectionState;
        if (s === "connected" && !P.ok) {
          P.ok = true; setViewers();
          patch(mid, cur => { if (!cur.live) return null; const o = { ...(cur.live.offers || {}) }, a = { ...(cur.live.answers || {}) }; delete o[vid]; delete a[vid]; return { ...cur, live: { ...cur.live, offers: o, answers: a } }; });
        }
        if (s === "failed" || s === "closed" || s === "disconnected") setTimeout(() => { if (["failed", "closed", "disconnected"].includes(pc.connectionState)) drop(vid); }, s === "disconnected" ? 8000 : 0);
      };
      await pc.setRemoteDescription({ type: "offer", sdp: off.sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      await patch(mid, cur => cur.live ? { ...cur, live: { ...cur.live, answers: { ...(cur.live.answers || {}), [vid]: pc.localDescription.sdp } } } : null);
    }
    function drop(vid) {
      const P = H.peers[vid]; if (!P) return; delete H.peers[vid];
      try { P.pc && P.pc.close(); } catch (_) {}
      if (P.ok) setViewers();
    }
    // Lista de repeticiones (sin imágenes) a cada espectador al conectar y cada vez que hay una nueva
    function meta(c) { const { frames, ...rest } = c; return { ...rest, nf: frames.length }; }
    function sendIndex(P) { if (P.dc && P.dc.readyState === "open") P.dc.send(JSON.stringify({ type: "index", clips: H.clips.map(meta) })); }
    async function sendFrames(P, id) {
      const c = H.clips.find(x => x.id === id); if (!c || !P.dc) return;
      P.q = P.q.then(async () => {
        for (let k = 0; k < c.frames.length; k++) {
          if (!P.dc || P.dc.readyState !== "open") return;
          while (P.dc.bufferedAmount > 1 << 20) await new Promise(r => setTimeout(r, 60));
          const f = c.frames[k], buf = await f.b.arrayBuffer(), head = new TextEncoder().encode(JSON.stringify({ id, k, t: f.t, p: f.p || null }));
          const out = new Uint8Array(2 + head.length + buf.byteLength); out[0] = head.length >> 8; out[1] = head.length & 255; out.set(head, 2); out.set(new Uint8Array(buf), 2 + head.length);
          P.dc.send(out.buffer);
        }
      });
    }
    function onMsg(P, ev) { try { const j = JSON.parse(ev.data); if (j.type === "get") sendFrames(P, j.id); } catch (_) {} }

    H.poll = setInterval(() => {
      if (H.stopped) return;
      const L = (Store.matches[mid] || {}).live || {}, offs = L.offers || {};
      Object.entries(offs).forEach(([vid, off]) => { if (!H.peers[vid] && off && off.sdp && now() - (off.at || 0) < 60000) answer(vid, off).catch(e => console.warn("directo", e)); });
    }, 1000);
    H.beat = setInterval(() => {
      if (H.stopped) return;
      const th = opts.thumb ? opts.thumb() : "";
      patch(mid, cur => cur.live && cur.live.on ? { ...cur, live: { ...cur.live, beat: now(), viewers: count(), ...(th ? { thumb: th } : {}) } } : null);
    }, BEAT);
    setTimeout(() => { const th = opts.thumb && opts.thumb(); if (th) patch(mid, cur => cur.live ? { ...cur, live: { ...cur.live, thumb: th } } : null); }, 2500);

    H.addClip = c => { H.clips.push(c); while (H.clips.length > 40) H.clips.shift(); Object.values(H.peers).forEach(P => P.dc && P.dc.readyState === "open" && P.dc.send(JSON.stringify({ type: "clip", clip: meta(c) }))); };
    H.stop = () => {
      if (H.stopped) return; H.stopped = true; clearInterval(H.poll); clearInterval(H.beat);
      Object.keys(H.peers).forEach(drop);
      patch(mid, cur => cur.live ? { ...cur, live: { ...cur.live, on: false, ended: now(), viewers: 0, offers: {}, answers: {} } } : null);
    };
    H.count = count;
    return H;
  }

  /* =================================================================
     REPETICIÓN (la misma en el móvil que graba y en los espectadores)
     ================================================================= */
  /* clip: {id, n, w, a, b, score, sets, dur, src, frames:[{t, b(Blob), p:[x,y]|null}], bounces:[[x,y]], track:true|false} */
  function playClip(box, clip, o = {}) {
    if (box._rp) box._rp.stop = true;
    const rp = box._rp = { stop: false, speed: o.speed || (clip.dur >= 8000 ? 0.6 : 1), track: !!o.track && !!clip.track };
    const W = clip.w0 || 426, Hh = clip.h0 || 240, winner = clip.w ? clip[clip.w] : null;
    box.hidden = false;
    box.innerHTML = `<div class="rp">
      <canvas width="${W}" height="${Hh}"></canvas>
      <div class="rp-top"><span class="rp-k">⟲ Repetición</span>${clip.best ? `<span class="rp-best">★ Punto del partido</span>` : ""}<span class="rp-sp">${rp.speed < 1 ? "Cámara lenta" : ""}</span></div>
      <button class="rp-x" aria-label="Cerrar repetición">×</button>
      <div class="rp-lower">${winner ? `<img src="${IMG(winner)}" alt="">` : ""}<div><small>Punto ${clip.n}${clip.dur ? ` · ${(clip.dur / 1000).toFixed(0)} s` : ""}</small><b>${winner ? "Punto para " + esc(nm(winner)) : "Jugada"}</b><span>${esc(clip.score || "")}</span></div></div>
      <div class="rp-bar"><i></i></div>
      <div class="rp-ctl"><button data-rp="speed">${rp.speed < 1 ? "Velocidad normal" : "Cámara lenta"}</button>${clip.track ? `<button data-rp="track" aria-pressed="${rp.track}">Seguimiento IA</button>` : ""}<button data-rp="again">↺ Otra vez</button></div>
    </div>`;
    const cv = box.querySelector("canvas"), g = cv.getContext("2d"), bar = box.querySelector(".rp-bar i");
    box.querySelector(".rp-x").onclick = () => { rp.stop = true; close(); };
    box.querySelector(".rp-ctl").onclick = e => {
      const b = e.target.closest("[data-rp]"); if (!b) return;
      if (b.dataset.rp === "speed") playClip(box, clip, { ...o, speed: rp.speed < 1 ? 1 : 0.5, track: rp.track });
      if (b.dataset.rp === "track") playClip(box, clip, { ...o, speed: rp.speed, track: !rp.track });
      if (b.dataset.rp === "again") playClip(box, clip, { ...o, speed: rp.speed, track: rp.track });
    };
    function close() { if (box._rp === rp) { box._rp = null; box.hidden = true; box.innerHTML = ""; } if (o.onEnd) o.onEnd(); }
    (async () => {
      const fr = clip.frames, trail = [];
      for (let k = 0; k < fr.length && !rp.stop; k++) {
        const f = fr[k];
        if (f.b) { try { const bmp = await createImageBitmap(f.b); g.drawImage(bmp, 0, 0, W, Hh); if (bmp.close) bmp.close(); } catch (_) {} }
        // trayectoria solo con posiciones realmente detectadas en esos fotogramas; nunca se inventa
        if (rp.track) {
          if (f.p) trail.push(f.p); if (trail.length > 14) trail.shift();
          if (trail.length > 1) { g.strokeStyle = "#E3FF3B"; g.lineWidth = 2.5; g.lineCap = "round"; g.beginPath(); trail.forEach(([x, y], j) => (j ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); }
          (clip.bounces || []).forEach(([x, y, kk]) => { if (k >= kk) { g.strokeStyle = "#5BFF7A"; g.lineWidth = 2; g.beginPath(); g.ellipse(x, y, 9, 4, 0, 0, 7); g.stroke(); } });
        }
        bar.style.width = `${((k + 1) / fr.length) * 100}%`;
        const dt = k + 1 < fr.length ? fr[k + 1].t - fr[k].t : 80;
        await new Promise(r => setTimeout(r, Math.min(300, Math.max(16, dt / rp.speed))));
      }
      if (!rp.stop) setTimeout(() => { if (!rp.stop) close(); }, 900);
    })();
    return rp;
  }

  /* =================================================================
     ESTADÍSTICAS VISUALES (todas salen del marcador: medidas, no estimadas)
     ================================================================= */
  // puntos: "a0b" = gana a, set 0, sacaba b
  const parsePts = ai => (ai && ai.pts || []).map(s => ({ w: s[0], set: +s.slice(1, -1), srv: s.slice(-1) }));
  function pressureStats(ai) {
    // Rehace el partido punto a punto con el motor de reglas para saber qué puntos fueron de break, set o partido
    const R = window.TLCRules, pts = parsePts(ai), out = { a: { bpW: 0, bpF: 0, bpS: 0, bpT: 0, big: 0, bigT: 0 }, b: { bpW: 0, bpF: 0, bpS: 0, bpT: 0, big: 0, bigT: 0 } };
    if (!R || !pts.length) return out;
    let st; try { st = R.create({ first: pts[0].srv, near: "a", golden: !!(ai.st && ai.st.golden) }); } catch (_) { return out; }
    for (const p of pts) {
      const pr = R.pressure(st);
      if (pr) {
        const rcv = R.O(R.server(st));
        if (pr.kind === "break") { out[rcv].bpT++; out[R.O(rcv)].bpF++; if (p.w === rcv) out[rcv].bpW++; else out[R.O(rcv)].bpS++; }
        ["a", "b"].forEach(x => out[x].bigT++); out[p.w].big++;
      }
      st = R.point(st, p.w);
    }
    return out;
  }
  function momentumSVG(m, ai) {
    const pts = parsePts(ai); if (pts.length < 2) return "";
    let d = 0; const ys = [0], sets = [];
    pts.forEach((p, i) => { d += p.w === "a" ? 1 : -1; ys.push(d); if (i && p.set !== pts[i - 1].set) sets.push(i); });
    const W = 320, H = 110, mx = Math.max(3, ...ys.map(Math.abs)), X = i => (i / (ys.length - 1)) * W, Y = v => H / 2 - (v / mx) * (H / 2 - 6);
    const line = ys.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");
    const area = `0,${H / 2} ${line} ${W},${H / 2}`;
    return `<figure class="vz-mom"><figcaption>Dominio del partido <small>punto a punto</small></figcaption>
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Evolución del partido punto a punto">
        <defs><clipPath id="mU"><rect x="0" y="0" width="${W}" height="${H / 2}"/></clipPath><clipPath id="mD"><rect x="0" y="${H / 2}" width="${W}" height="${H / 2}"/></clipPath></defs>
        <polygon points="${area}" fill="${col(m.a)}" opacity=".55" clip-path="url(#mU)"/><polygon points="${area}" fill="${col(m.b)}" opacity=".55" clip-path="url(#mD)"/>
        <line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="rgba(255,255,255,.35)" stroke-width="1"/>
        ${sets.map(i => `<line x1="${X(i)}" x2="${X(i)}" y1="0" y2="${H}" stroke="rgba(255,255,255,.4)" stroke-dasharray="3 3"/>`).join("")}
        <polyline points="${line}" fill="none" stroke="#fff" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
      </svg><div class="vz-mom-k"><span style="--c:${col(m.a)}">${esc(nm(m.a))}</span><span style="--c:${col(m.b)}">${esc(nm(m.b))}</span></div></figure>`;
  }
  function statsHTML(m, ai) {
    if (!ai || !ai.st) return `<p class="vz-empty">Aún no hay puntos apuntados.</p>`;
    const st = ai.st, a = st.stats.a, b = st.stats.b, pts = parsePts(ai), ps = pressureStats(ai);
    const faults = a.s1 > a.s1In || b.s1 > b.s1In || a.df || b.df;
    const pc = (x, y) => (y ? Math.round(100 * x / y) : null);
    const bar = (lbl, va, vb, ra, rb, unit = "") => {
      if (va == null && vb == null) return "";
      const A = va || 0, B = vb || 0, tot = A + B || 1;
      return `<div class="vz-row"><b class="${A > B ? "hi" : ""}">${va == null ? "–" : va + unit}${ra ? `<small>${ra}</small>` : ""}</b><span>${lbl}</span><b class="${B > A ? "hi" : ""}">${vb == null ? "–" : vb + unit}${rb ? `<small>${rb}</small>` : ""}</b>
        <div class="vz-bar"><i style="width:${(A / tot) * 100}%;--c:${col(m.a)}"></i><i style="width:${(B / tot) * 100}%;--c:${col(m.b)}"></i></div></div>`;
    };
    const set = (lbl, rows) => rows.join("") ? `<section class="vz-sec"><h4>${lbl}</h4>${rows.join("")}</section>` : "";
    const perSet = [...new Set(pts.map(p => p.set))].map(si => { const P = pts.filter(p => p.set === si); return [si, P.filter(p => p.w === "a").length, P.filter(p => p.w === "b").length]; });
    const head = `<div class="vz-head"><div style="--c:${col(m.a)}"><img src="${IMG(m.a)}" alt=""><b>${esc(nm(m.a))}</b></div><div class="vz-tot"><b>${a.pts}</b><span>puntos</span><b>${b.pts}</b></div><div style="--c:${col(m.b)}"><b>${esc(nm(m.b))}</b><img src="${IMG(m.b)}" alt=""></div></div>`;
    return `<div class="vz">${head}${momentumSVG(m, ai)}
      ${set("Saque", [
        bar("Puntos ganados con su saque", pc(a.srvWon, a.srvPts), pc(b.srvWon, b.srvPts), `${a.srvWon}/${a.srvPts}`, `${b.srvWon}/${b.srvPts}`, "%"),
        faults ? bar("1.er saque dentro", pc(a.s1In, a.s1), pc(b.s1In, b.s1), `${a.s1In}/${a.s1}`, `${b.s1In}/${b.s1}`, "%") : "",
        faults ? bar("Ganados con 1.er saque", pc(a.s1Won, a.s1In), pc(b.s1Won, b.s1In), "", "", "%") : "",
        faults ? bar("Ganados con 2.º saque", pc(a.s2Won, a.s2), pc(b.s2Won, b.s2), "", "", "%") : "",
        faults ? bar("Dobles faltas", a.df, b.df) : ""])}
      ${set("Resto", [bar("Puntos ganados al resto", pc(a.rcvWon, b.srvPts), pc(b.rcvWon, a.srvPts), `${a.rcvWon}/${b.srvPts}`, `${b.rcvWon}/${a.srvPts}`, "%")])}
      ${set("Momentos decisivos", [
        ps.a.bpT + ps.b.bpT ? bar("Bolas de break ganadas", ps.a.bpW, ps.b.bpW, `de ${ps.a.bpT}`, `de ${ps.b.bpT}`) : "",
        ps.a.bpF + ps.b.bpF ? bar("Bolas de break salvadas", ps.a.bpS, ps.b.bpS, `de ${ps.a.bpF}`, `de ${ps.b.bpF}`) : "",
        ps.a.bigT ? bar("Puntos importantes ganados", ps.a.big, ps.b.big, `de ${ps.a.bigT}`, "") : "",
        bar("Mejor racha de puntos", a.bestStreak, b.bestStreak)])}
      ${perSet.length ? `<section class="vz-sec"><h4>Puntos por set</h4><div class="vz-sets">${perSet.map(([si, x, y]) => `<div><small>${st.sets[si] && st.sets[si].st ? "Super TB" : "Set " + (si + 1)}</small><div class="vz-sb"><i style="height:${(x / Math.max(1, x + y)) * 100}%;--c:${col(m.a)}"></i><i style="height:${(y / Math.max(1, x + y)) * 100}%;--c:${col(m.b)}"></i></div><span>${x}–${y}</span></div>`).join("")}</div></section>` : ""}
      <p class="vz-src">✓ Medido con el marcador del partido (${st.n} puntos). ${faults ? "" : "Las cifras de primer saque y dobles faltas salen cuando se marcan las faltas de saque."} Los winners, errores, golpes por punto y mapas de calor necesitan la visión con cámara fija: no se muestran hasta que sean fiables.</p></div>`;
  }

  /* =================================================================
     MATCH CENTER (espectadores)
     ================================================================= */
  let MC = null;
  function scoreHTML(m) {
    const ai = m.ai, R = window.TLCRules;
    if (!ai || !ai.st || !R) return `<div class="mc-sb"><div class="mc-sbr"><b>${esc(scoreText(m)) || "0-0"}</b></div></div>`;
    const st = ai.st, L = R.label(st), sets = R.toSets(st), srv = R.server(st), pr = R.pressure(st);
    const row = sd => `<div class="mc-sbr" style="--c:${col(m[sd])}"><img src="${IMG(m[sd])}" alt=""><b>${esc(nm(m[sd]))}</b><i class="mc-srv ${srv === sd && !st.done ? "on" : ""}"></i>${sets.map((x, i) => `<span class="mc-set ${i === sets.length - 1 && !st.done ? "cur" : ""}">${x[sd]}${x.tb ? `<sup>${x.tb[sd]}</sup>` : ""}</span>`).join("")}${st.done ? "" : `<span class="mc-gp" data-k="${sd}${L[sd]}">${L[sd]}</span>`}</div>`;
    const chip = pr ? `<em class="hot">Bola de ${pr.kind} · ${esc(nm(m[pr.w]))}</em>` : L.txt && !st.done ? `<em>${esc(L.txt)}</em>` : st.serveN === 2 ? `<em>2.º saque</em>` : "";
    return `<div class="mc-sb">${row("a")}${row("b")}${chip ? `<div class="mc-chip">${chip}</div>` : ""}</div>`;
  }
  function openCenter(mid, tab = "live") {
    closeCenter();
    const m = getMatch(mid); if (!m || !m.a || !m.b) return;
    const el = document.createElement("div"); el.id = "tlc-mc"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "TLC LIVE");
    document.body.appendChild(el); document.body.classList.add("mc-on");
    MC = { mid, el, tab, clips: {}, order: [], vid: null, pc: null, dc: null, tries: 0, status: "idle", rev: -1, key: "" };
    el.innerHTML = `<div class="mc">
      <header class="mc-top"><button class="mc-back" data-mc="close" aria-label="Cerrar">‹</button><div class="mc-brand"><b>TLC</b> LIVE</div><span class="mc-state"></span><span class="mc-view"></span><span class="mc-time"></span></header>
      <div class="mc-stage"><video class="mc-video" playsinline autoplay muted></video><div class="mc-novid"></div><div class="mc-ovl"></div><div class="mc-rp" hidden></div>
        <div class="mc-conn"></div><button class="mc-fs" data-mc="fs" aria-label="Pantalla completa">⤢</button><button class="mc-snd" data-mc="snd" aria-label="Sonido" hidden>🔇</button></div>
      <nav class="mc-tabs">${[["live", "Live"], ["stats", "Estadísticas"], ["replays", "Repeticiones"], ["info", "Información"]].map(([k, l]) => `<button data-mc-tab="${k}" aria-pressed="${k === tab}">${l}</button>`).join("")}</nav>
      <div class="mc-body"></div></div>`;
    paint(true); connect();
    MC.tick = setInterval(() => paint(false), 700);
    try { history.replaceState(null, "", "#live-" + mid); } catch (_) {}
  }
  function closeCenter() {
    if (!MC) return;
    clearInterval(MC.tick); clearTimeout(MC.retryT); hangup();
    MC.el.remove(); document.body.classList.remove("mc-on"); MC = null;
    try { if (location.hash.startsWith("#live-")) history.replaceState(null, "", "#hoy"); } catch (_) {}
  }
  function paint(force) {
    if (!MC) return;
    const m = getMatch(MC.mid), L = m.live || {}, on = liveOn(m), $ = s => MC.el.querySelector(s);
    $(".mc-state").innerHTML = on ? `<span class="livedot"></span>EN DIRECTO` : (m.status === "done" || result(m)) ? "FINALIZADO" : m.status === "live" ? `<span class="livedot"></span>MARCADOR EN DIRECTO` : "SIN EMISIÓN";
    $(".mc-view").textContent = on ? `👁 ${L.viewers || 0}` : "";
    $(".mc-time").textContent = L.started && on ? fmtDur(now() - L.started) : "";
    $(".mc-ovl").innerHTML = scoreHTML(m);
    $(".mc-novid").innerHTML = on ? "" : `<div><b>${esc(nm(m.a))} <em>vs</em> ${esc(nm(m.b))}</b><span>${result(m) ? "Partido terminado" : m.status === "live" ? "Sin cámara: marcador en directo" : "Aún no ha empezado la emisión"}</span></div>`;
    $(".mc-novid").hidden = on && MC.status === "connected";
    const conn = { idle: "", connecting: "Conectando con la cámara…", connected: "", full: `Directo lleno (${MAX_VIEWERS}/${MAX_VIEWERS}). Prueba en un rato.`, lost: "Se ha perdido la señal. Reconectando…", off: "" }[MC.status] || "";
    $(".mc-conn").textContent = on ? conn : ""; $(".mc-conn").hidden = !on || !conn;
    const key = `${MC.tab}|${m.ai ? m.ai.rev : 0}|${MC.order.length}|${on}|${result(m) ? 1 : 0}`;
    if (!force && key === MC.key) return; MC.key = key;
    const body = $(".mc-body");
    if (MC.tab === "live") body.innerHTML = liveTab(m);
    if (MC.tab === "stats") body.innerHTML = statsHTML(m, m.ai);
    if (MC.tab === "replays") body.innerHTML = replaysTab(m);
    if (MC.tab === "info") body.innerHTML = infoTab(m);
    if (on && MC.status === "off") connect();
  }
  function liveTab(m) {
    const ai = m.ai, st = ai && ai.st, R = window.TLCRules;
    const last = st && st.last && st.last.w ? `Último punto: <b>${esc(nm(m[st.last.w]))}</b>${st.last.df ? " · doble falta" : ""}` : "";
    const recent = MC.order.slice(-3).reverse().map(id => MC.clips[id]).filter(Boolean);
    return `<div class="mc-big">${scoreHTML(m)}</div>${last ? `<p class="mc-last">${last}</p>` : ""}
      ${recent.length ? `<h4 class="mc-h">Últimas jugadas</h4><div class="mc-clips">${recent.map(clipCard).join("")}</div>` : ""}
      ${st ? `<h4 class="mc-h">Así va</h4>${momentumSVG(m, ai) || `<p class="vz-empty">El gráfico aparece con los primeros puntos.</p>`}` : ""}`;
  }
  function clipCard(c) {
    const w = c.w ? c[c.w] : null;
    return `<button class="mc-clip" data-mc-clip="${c.id}" style="--c:${w ? col(w) : "#E3FF3B"}">${c.thumb ? `<img src="${c.thumb}" alt="">` : `<span class="mc-clip-ph">▶</span>`}
      ${c.best ? `<em class="best">★ Punto del partido</em>` : ""}<div><small>Punto ${c.n} · ${(c.dur / 1000).toFixed(0)} s</small><b>${w ? esc(nm(w)) : "Jugada"}</b><span>${esc(c.score || "")}</span></div></button>`;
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
      <dl class="mc-dl"><dt>Competición</dt><dd>Legends Cup · ${m.playoff ? esc(PO_LABEL[m.id] || "Playoff") : "Jornada " + m.j}</dd>
      ${m.date ? `<dt>Día</dt><dd>${esc(fmtDay(m.date))}${m.time ? " · " + esc(m.time) : ""}</dd>` : ""}${m.court ? `<dt>Pista</dt><dd>${esc(m.court)}</dd>` : ""}
      ${L.host ? `<dt>Emite</dt><dd>${esc(nm(L.host))}</dd>` : ""}${L.started ? `<dt>Empezó</dt><dd>${new Date(L.started).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}</dd>` : ""}
      <dt>Quién puede verlo</dt><dd>Solo los jugadores de la liga con su cuenta. El vídeo va directo del móvil que graba al tuyo y no se guarda en ningún servidor.</dd></dl>`;
  }

  /* ---------- Conexión del espectador ---------- */
  function hangup() { if (!MC) return; try { MC.pc && MC.pc.close(); } catch (_) {} MC.pc = null; MC.dc = null; }
  async function connect() {
    if (!MC) return; const mid = MC.mid, m = getMatch(mid);
    if (!liveOn(m)) { MC.status = "off"; return; }
    hangup(); MC.status = "connecting"; const vid = MC.vid = rid();
    const pc = MC.pc = new RTCPeerConnection({ iceServers: await ice() });
    pc.addTransceiver("video", { direction: "recvonly" });
    const dc = MC.dc = pc.createDataChannel("tlc"); dc.binaryType = "arraybuffer";
    dc.onmessage = onData;
    pc.ontrack = e => { const v = MC && MC.el.querySelector(".mc-video"); if (v) { v.srcObject = e.streams[0] || new MediaStream([e.track]); v.play().catch(() => {}); } };
    pc.onconnectionstatechange = () => {
      if (!MC || MC.pc !== pc) return;
      const s = pc.connectionState;
      if (s === "connected") { MC.status = "connected"; MC.tries = 0; paint(true); }
      if (s === "failed" || s === "disconnected") { MC.status = "lost"; paint(true); clearTimeout(MC.retryT); MC.retryT = setTimeout(() => { if (MC && MC.pc === pc && pc.connectionState !== "connected") retry(); }, s === "failed" ? 500 : 5000); }
    };
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    if (!MC || MC.pc !== pc) return;
    await patch(mid, cur => cur.live && cur.live.on ? { ...cur, live: { ...cur.live, offers: { ...(cur.live.offers || {}), [vid]: { sdp: pc.localDescription.sdp, who: (S && S.me) || "", at: now() } } } } : null);
    const t0 = now();
    const wait = setInterval(async () => {
      if (!MC || MC.pc !== pc) return clearInterval(wait);
      const ans = (((Store.matches[mid] || {}).live || {}).answers || {})[vid];
      if (ans === "FULL") { clearInterval(wait); MC.status = "full"; paint(true); MC.retryT = setTimeout(retry, 30000); return; }
      if (ans) { clearInterval(wait); try { await pc.setRemoteDescription({ type: "answer", sdp: ans }); } catch (e) { console.warn(e); retry(); } return; }
      if (now() - t0 > 25000) { clearInterval(wait); retry(); }
    }, 900);
  }
  function retry() { if (!MC) return; MC.tries++; const m = getMatch(MC.mid); if (!liveOn(m)) { MC.status = "off"; hangup(); paint(true); return; } MC.status = "lost"; paint(true); clearTimeout(MC.retryT); MC.retryT = setTimeout(connect, Math.min(15000, 1500 * MC.tries)); }
  function onData(ev) {
    if (!MC) return;
    if (typeof ev.data === "string") {
      let j; try { j = JSON.parse(ev.data); } catch (_) { return; }
      if (j.type === "index") j.clips.forEach(addClip);
      if (j.type === "clip") { addClip(j.clip); if (j.clip.dur >= 8000 && MC.tab === "live") watchClip(j.clip.id); }
      return;
    }
    const u = new Uint8Array(ev.data), hl = (u[0] << 8) | u[1], head = JSON.parse(new TextDecoder().decode(u.slice(2, 2 + hl)));
    const c = MC.clips[head.id]; if (!c) return;
    c.frames[head.k] = { t: head.t, p: head.p, b: new Blob([u.slice(2 + hl)], { type: "image/jpeg" }) };
    c.got = (c.got || 0) + 1;
    if (c.got === c.nf && c.waiting) { c.waiting = false; play(c); }
  }
  function addClip(c) {
    if (MC.clips[c.id]) return;
    MC.clips[c.id] = { ...c, frames: new Array(c.nf), got: 0 }; MC.order.push(c.id);
    const L = MC.order.map(id => MC.clips[id]); const best = L.reduce((x, y) => (y.dur > (x ? x.dur : 0) ? y : x), null);
    L.forEach(x => (x.best = x === best && x.dur >= 6000));
    MC.key = "";
  }
  function watchClip(id) {
    const c = MC.clips[id]; if (!c) return;
    if (c.got >= c.nf) return play(c);
    c.waiting = true; c.got = 0; c.frames = new Array(c.nf);
    if (MC.dc && MC.dc.readyState === "open") MC.dc.send(JSON.stringify({ type: "get", id })); else toast("Sin conexión con la cámara");
  }
  function play(c) { const box = MC.el.querySelector(".mc-rp"); playClip(box, { ...c, frames: c.frames.filter(Boolean) }, { track: false }); MC.el.querySelector(".mc-stage").scrollIntoView({ block: "nearest", behavior: "smooth" }); }

  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-mc],[data-mc-tab],[data-mc-clip],[data-tlc-watch],[data-tlc-cast]"); if (!t) return;
    if (t.dataset.tlcWatch) { e.preventDefault(); if (typeof closeModal === "function") closeModal(); return openCenter(t.dataset.tlcWatch); }
    if (t.dataset.tlcCast) { e.preventDefault(); if (typeof closeModal === "function") closeModal(); return window.TLCAiLive && TLCAiLive.open(t.dataset.tlcCast, { ai: isAdm() }); }
    if (!MC) return;
    if (t.dataset.mcTab) { MC.tab = t.dataset.mcTab; MC.el.querySelectorAll("[data-mc-tab]").forEach(b => b.setAttribute("aria-pressed", b === t)); MC.key = ""; return paint(true); }
    if (t.dataset.mcClip) return watchClip(t.dataset.mcClip);
    const k = t.dataset.mc;
    if (k === "close") return closeCenter();
    if (k === "fs") {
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
      const L = m.live || {}, on = liveOn(m), ai = m.ai, R = window.TLCRules, st = ai && ai.st, lbl = st && R && !st.done ? R.label(st) : null;
      return `<article class="ln-card" style="--ca:${col(m.a)};--cb:${col(m.b)}">
        <div class="ln-media">${on && L.thumb ? `<img class="ln-thumb" src="${L.thumb}" alt="">` : `<div class="ln-faces"><img src="${BODY(m.a)}" alt=""><img src="${BODY(m.b)}" alt=""></div>`}
          <span class="ln-badge">${on ? `<span class="livedot"></span>EN DIRECTO` : "MARCADOR EN DIRECTO"}</span>${on ? `<span class="ln-eye">👁 ${L.viewers || 0} · ${fmtDur(now() - (L.started || now()))}</span>` : ""}</div>
        <div class="ln-score">${["a", "b"].map(sd => `<div><img src="${IMG(m[sd])}" alt=""><b>${esc(nm(m[sd]))}</b><span class="num">${(m.sets && m.sets.length ? m.sets : [{ a: 0, b: 0 }]).map(s => s[sd]).join(" ")}</span>${lbl ? `<i>${lbl[sd]}</i>` : ""}</div>`).join("")}</div>
        <button class="btn ball ln-go" ${on ? `data-tlc-watch="${m.id}"` : `data-open-match="${m.id}"`}>${on ? "▶ Entrar a verlo" : "Ver marcador"}</button></article>`;
    }).join("")}</div></section>`;
  }

  /* ---------- Ficha del partido: entrar a verlo / retransmitir ---------- */
  const prevOpen = window.openMatch;
  window.openMatch = function (id) {
    const r = prevOpen.apply(this, arguments);
    try {
      const m = getMatch(id), body = document.querySelector("#modal .sheet-body");
      if (body && m && m.a && m.b) {
        let h = "";
        if (liveOn(m)) h += `<button class="btn ball mc-cta" data-tlc-watch="${id}"><span class="livedot"></span> Ver en directo · TLC LIVE${(m.live.viewers || 0) ? ` · 👁 ${m.live.viewers}` : ""}</button>`;
        else if (!result(m) && plays(m) && !isAdm() && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) h += `<button class="btn ghost mc-cta" data-tlc-cast="${id}">📡 Retransmitir el partido en directo</button>`;
        if (h) body.insertAdjacentHTML("afterbegin", `<div class="mc-ctas">${h}</div>`);
      }
    } catch (e) { console.error(e); }
    return r;
  };

  // Aviso del directo (#live-<partido>) o enlace compartido: abrir el Match Center cuando haya datos
  function fromHash() {
    const h = location.hash; if (!h.startsWith("#live-")) return;
    const mid = decodeURIComponent(h.slice(6)); let n = 0;
    const t = setInterval(() => { n++; const m = typeof getMatch === "function" && getMatch(mid); if ((m && m.a && Store && (Store.first || Store.local)) || n > 40) { clearInterval(t); if (m && m.a) openCenter(mid); } }, 500);
  }
  window.addEventListener("hashchange", fromHash); fromHash();

  window.TLCLive = { host, playClip, statsHTML, momentumSVG, nowHTML, openCenter, closeCenter, liveOn, MAX_VIEWERS };
})();
