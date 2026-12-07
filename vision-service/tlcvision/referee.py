"""Eventos y árbitro.

1. Candidatos a evento sobre la trayectoria de la bola (cambios bruscos de dirección).
2. Probabilidad de golpe vs bote (física + cercanía a un jugador).
3. Peloteo legal con la gramática del tenis: `third_party/rally_decode.py` (Tennis-Vision, MIT).
4. Árbitro: saque dentro/fuera, bola fuera, doble bote → eventos estructurados con confianza y pruebas.
   Si no hay pruebas suficientes devuelve UNKNOWN: nunca rellena con suposiciones.
"""
from __future__ import annotations
import math
import numpy as np
from .court import proj, W_D, W_S, LEN, NET, SB, AL
from .third_party.rally_decode import decode_rally, MEASURED_DELETION_PRIOR
from . import pose as PO

LEVELS = ((0.85, "alta"), (0.6, "media"), (0.0, "baja"))
LET_IMPLEMENTED = False      # detectar el toque de red requiere más datos: hoy se marca a mano


def level(c):
    return next(l for t, l in LEVELS if c >= t)


def ev(type_, frame, fps, conf, reason, **kw):
    return dict(type=type_, frame=int(frame), t=round(frame / fps, 2), conf=round(float(conf), 2), level=level(conf), reason=reason, **kw)


# ---------- 1–2: candidatos y probabilidad de golpe ----------
def candidates(P, courts):
    pts = [(i, p) for i, p in enumerate(P) if p and courts[i] is not None]
    out = []
    for k in range(2, len(pts) - 2):
        (ia, A), (ic, C), (ie, E) = pts[k - 2], pts[k], pts[k + 2]
        if ie - ia > 8: continue
        v1 = ((C[0] - A[0]) / (ic - ia), (C[1] - A[1]) / (ic - ia)); v2 = ((E[0] - C[0]) / (ie - ic), (E[1] - C[1]) / (ie - ic))
        turn = math.hypot(v2[0] - v1[0], v2[1] - v1[1]); sp = max(1.0, math.hypot(*v1))
        if turn / sp < 0.6 or turn < 3: continue
        H = courts[ic]["H"]; ga, gc, ge = proj(H, [A, C, E])
        out.append(dict(i=ic, x=C[0], y=C[1], g=(float(gc[0]), float(gc[1])), r=turn / sp,
                        depth_flip=bool(np.sign(gc[1] - ga[1]) != np.sign(ge[1] - gc[1]) and abs(gc[1] - ga[1]) + abs(ge[1] - gc[1]) > 0.6),
                        x_flip=bool(np.sign(v1[0]) != np.sign(v2[0]) and abs(v1[0]) > 1 and abs(v2[0]) > 1)))
    merged = []
    for c in out:
        if merged and c["i"] - merged[-1]["i"] < 6:
            if c["r"] > merged[-1]["r"]: merged[-1] = c
        else: merged.append(c)
    return merged


def nearest_player(c, players_at):
    """Jugador más cercano a la bola en ese fotograma (por caja), con su distancia relativa a la altura de la caja."""
    best = []
    for d in players_at(c["i"]):
        x0, y0, x1, y1 = d["box"]; hgt = max(1, y1 - y0)
        dx = max(x0 - c["x"], 0, c["x"] - x1); dy = max(y0 - c["y"], 0, c["y"] - y1)
        best.append((math.hypot(dx, dy) / hgt, d))
    best.sort(key=lambda b: b[0])
    return best


def p_contact(c, near):
    """Probabilidad de golpe: un golpe invierte el sentido hacia la red y ocurre junto a un jugador; un bote no."""
    s = -0.6 + (1.8 if c["depth_flip"] else 0) + (0.7 if c["x_flip"] else 0)
    if near:
        d = near[0][0]
        s += 1.6 if d < 0.25 else 0.6 if d < 0.6 else -1.0
    s += PO.logit(c.get("pose"))          # muñecas/tobillos, si se midieron
    return 1 / (1 + math.exp(-s))


# ---------- 3–4: peloteos y árbitro ----------
def split_rallies(P, fps, gap_s=1.2):
    idx = [i for i, p in enumerate(P) if p]
    R, cur = [], []
    for i in idx:
        if cur and i - cur[-1] > gap_s * fps:
            R.append(cur); cur = []
        cur.append(i)
    if cur: R.append(cur)
    return [(r[0], r[-1], len(r)) for r in R if r[-1] - r[0] > 0.6 * fps]


def sigma_m(H, x, y, px=4.0):
    """Incertidumbre (m) de una posición en la pista si el punto puede estar mal por `px` píxeles."""
    a, b, c = proj(H, [(x, y), (x + px, y), (x, y + px)])
    return float(max(np.hypot(*(b - a)), np.hypot(*(c - a))))


def inside(g, doubles, rally_part):
    """Margen (m) a la línea más cercana; positivo dentro. Saque: cuadro; peloteo: pista (individuales o dobles)."""
    x0, x1 = (0, W_D) if doubles and rally_part == "rally" else (AL, AL + W_S)
    return min(g[0] - x0, x1 - g[0]), x0, x1


def judge_rally(r0, r1, n_seen, cands, courts, players_at, fps, doubles, state):
    """state: {'serve_n': 1|2} se arrastra entre peloteos del mismo punto."""
    out, H = [], None
    cov = n_seen / max(1, r1 - r0 + 1)
    C = [c for c in cands if r0 <= c["i"] <= r1]
    seq = []
    for c in C:
        near = nearest_player(c, players_at); c["near"] = near
        pc = p_contact(c, near)
        side = (near[0][1]["side"] if near and near[0][0] < 0.6 and "side" in near[0][1] else ("near" if c["g"][1] < NET else "far"))
        seq.append((c["i"], pc, side)); c["pc"] = pc; c["side"] = side
    dec = decode_rally(seq, deletion_prior=MEASURED_DELETION_PRIOR)
    byi = {c["i"]: c for c in C}
    events = sorted([("contact", f) for f in dec.contacts] + [("bounce", f) for f in dec.bounces], key=lambda e: e[1])
    diag = dec.diagnostics() | {"coverage": round(cov, 2)}
    for kind, f in events:
        c = byi[f]; H = courts[f]["H"]
        if kind == "contact":
            near = c["near"]
            if near and near[0][0] < 0.6:
                d = near[0][1]; second = near[1][0] if len(near) > 1 and near[1][1].get("side") == d.get("side") else 9
                conf = min(0.95, c["pc"]) * (0.6 if second - near[0][0] < 0.3 else 1.0)   # dos jugadores igual de cerca → duda
                out.append(ev("RACKET_CONTACT", f, fps, conf, "golpe junto al jugador", player=dict(side=d.get("side"), slot=d.get("slot"), track=d.get("tid")),
                              evidence=dict(img=[round(c["x"]), round(c["y"])], dist_rel=round(near[0][0], 2), pose=c.get("pose"))))
            else:
                out.append(ev("RACKET_CONTACT", f, fps, c["pc"] * 0.6, "golpe sin jugador cerca", player=None, evidence=dict(img=[round(c["x"]), round(c["y"])])))
        else:
            out.append(ev("BALL_BOUNCE", f, fps, 1 - c["pc"], "bote", player=None, evidence=dict(img=[round(c["x"]), round(c["y"])], pose=c.get("pose"), court=[round(c["g"][0], 2), round(c["g"][1], 2)])))
    # ---- árbitro ----
    contacts = [e for e in out if e["type"] == "RACKET_CONTACT"]; bounces = [e for e in out if e["type"] == "BALL_BOUNCE"]
    base_conf = min(1.0, cov / 0.7)
    if not contacts or not bounces:
        out.append(ev("UNKNOWN", r1, fps, 0.0, "No se ven a la vez un golpe y un bote: no se puede saber qué pasó", evidence=diag)); return out, diag
    first = contacts[0]; srv = first.get("player") or {}
    srv_side = srv.get("side")
    g_srv = None
    # ¿parece un saque? jugador cerca de su fondo y bola por encima de su cabeza
    d0 = byi[first["frame"]]["near"][0][1] if byi[first["frame"]].get("near") else None
    is_serve = bool(d0 and d0.get("g") and (d0["g"][1] < 1.5 or d0["g"][1] > LEN - 1.5) and byi[first["frame"]]["y"] < d0["box"][1] + 0.15 * (d0["box"][3] - d0["box"][1]))
    after = [b for b in bounces if b["frame"] > first["frame"]]
    # un saque tiene que botar primero en el campo contrario; si no, no era un saque (o no se vio)
    if is_serve and after and srv_side and (("near" if after[0]["evidence"]["court"][1] < NET else "far") == srv_side):
        is_serve = False
    if is_serve and after and srv_side:
        b = after[0]; g = b["evidence"]["court"]; H = courts[b["frame"]]["H"]; sg = sigma_m(H, *b["evidence"]["img"])
        deuce = (d0["g"][0] > W_D / 2) if srv_side == "near" else (d0["g"][0] < W_D / 2)
        c = W_D / 2
        box = ([AL, c] if deuce else [c, AL + W_S]) if srv_side == "near" else ([c, AL + W_S] if deuce else [AL, c])
        ylo, yhi = (NET, LEN - SB) if srv_side == "near" else (SB, NET)
        m = min(g[0] - box[0], box[1] - g[0], g[1] - ylo, yhi - g[1])
        conf = base_conf * min(1.0, abs(m) / (2 * sg + 0.05)) * b["conf"]
        if m < 0:
            t = "FIRST_SERVE_FAULT" if state["serve_n"] == 1 else "SECOND_SERVE_FAULT"
            out.append(ev(t, b["frame"], fps, conf, f"Saque fuera del cuadro por {abs(m) * 100:.0f} cm (±{sg * 100:.0f})", player=srv, evidence=dict(court=g, margin_m=round(m, 2), sigma_m=round(sg, 2), box=box)))
            if t == "SECOND_SERVE_FAULT":
                state["serve_n"] = 1
                out.append(ev("POINT_WINNER" if conf >= 0.6 else "UNKNOWN", b["frame"], fps, conf, "Doble falta", side="far" if srv_side == "near" else "near", evidence=diag))
            else: state["serve_n"] = 2
            return out, diag
        bounces_play = after[1:]
    else:
        bounces_play = after if after else bounces
    state["serve_n"] = 1
    # bola fuera o doble bote en el peloteo
    prev = None
    for b in bounces_play:
        g = b["evidence"]["court"]; H = courts[b["frame"]]["H"]; sg = sigma_m(H, *b["evidence"]["img"])
        side = "near" if g[1] < NET else "far"
        x0, x1 = (0, W_D) if doubles else (AL, AL + W_S)
        m = min(g[0] - x0, x1 - g[0], (g[1] if side == "near" else LEN - g[1]))
        hit_between = prev is not None and any(prev["frame"] < k["frame"] < b["frame"] for k in contacts)
        if prev is not None and not hit_between and ("near" if prev["evidence"]["court"][1] < NET else "far") == side:
            conf = base_conf * 0.8 * min(prev["conf"], b["conf"])
            win = "far" if side == "near" else "near"
            out.append(ev("POINT_WINNER" if conf >= 0.6 else "UNKNOWN", b["frame"], fps, conf, "Doble bote", side=win, evidence=diag)); return out, diag
        if m < 0:
            conf = base_conf * min(1.0, abs(m) / (2 * sg + 0.05)) * b["conf"]
            out.append(ev("BALL_OUT", b["frame"], fps, conf, f"Bote fuera por {abs(m) * 100:.0f} cm (±{sg * 100:.0f})", evidence=dict(court=g, margin_m=round(m, 2), sigma_m=round(sg, 2))))
            out.append(ev("POINT_WINNER" if conf >= 0.6 else "UNKNOWN", b["frame"], fps, conf, "El último golpe fue fuera", side=side, evidence=diag)); return out, diag
        prev = b
    out.append(ev("UNKNOWN", r1, fps, 0.0, "La bola se pierde sin un final claro (red, ganador o fuera de cámara)", evidence=diag))
    return out, diag
