"""Análisis de un vídeo real, leyéndolo por partes (sirve para partidos largos).

Salida:
  events.jsonl   un evento por línea (BALL_DETECTED muestreado, PLAYER_POSITION, RACKET_CONTACT,
                 BALL_BOUNCE, BALL_OUT, FIRST/SECOND_SERVE_FAULT, POINT_WINNER, UNKNOWN)
  summary.json   cobertura, filtros, avisos y tiempos
  evidence/      un fotograma por evento importante (para revisar y para el dataset)
  annotated.mp4  opcional
"""
from __future__ import annotations
import json, os, shutil, time
import cv2
import numpy as np
from . import court as C, ball as B, players as PL, referee as RF, pose as PO


def analyze(path, out_dir, doubles=False, yolo=None, player_every=4, calib=None, max_seconds=0, annotate=False, log=print, pose=None):
    t0 = time.time(); ev_dir = os.path.join(out_dir, "evidence")
    if os.path.isdir(ev_dir): shutil.rmtree(ev_dir)          # nunca mezclar pruebas de un análisis anterior
    os.makedirs(ev_dir, exist_ok=True)
    cap = cv2.VideoCapture(path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    warnings = []
    if not (23 <= fps <= 31):
        warnings.append(f"{fps:.0f} fps: los umbrales están medidos a 25–30 fps; los resultados son orientativos")
    ct = C.CourtTracker(every=3, calib=calib)
    pt = PL.PlayerTracker(doubles=doubles) if yolo else None
    win, courts, cands, players, roster_warn, ts_ms = [], [], [], {}, {}, []
    scale = None; i = 0; t_play = 0.0
    while True:
        ok, f = cap.read()
        if not ok or (max_seconds and i >= max_seconds * fps): break
        if scale is None: scale = max(f.shape[:2]) / 1024
        ts_ms.append(cap.get(cv2.CAP_PROP_POS_MSEC))     # tiempo real del fotograma (los móviles graban a fps variable)
        courts.append(ct.update(i, f))
        if pt and i % player_every == 0 and courts[i] is not None:
            ts = time.time(); dets = pt.update(i, PL.detect(f, yolo, courts[i])); t_play += time.time() - ts
            near, far, w = pt.roster(dets); players[i] = [d for d in dets if not d.get("extra")]   # en individuales, solo los 2 jugadores
            if w: roster_warn[i] = w
        win.append(f)
        if len(win) == 3:
            k = i - 1
            cands.append(B.candidates(win[0], win[1], win[2], courts[k], scale) if courts[k] is not None else [])
            win.pop(0)
        elif i == 0: cands.append([])
        i += 1
    cands.append([]); cap.release(); n = i
    cands = cands[:n]
    # trayectoria global
    tr = B.Tracklets()
    for k, cs in enumerate(cands): tr.push(k, cs)
    P = B.interpolate(B.best_path(tr.finish(), n))
    seen = sum(p is not None for p in P)
    pf = sorted(players)

    def players_at(k):
        if not pf: return []
        j = min(pf, key=lambda x: abs(x - k))
        return players[j] if abs(j - k) <= player_every * 2 else []

    events = []
    for k in range(0, n, max(1, int(fps // 2))):      # muestra de la bola cada medio segundo
        if P[k] and courts[k] is not None:
            g = C.proj(courts[k]["H"], [P[k]])[0]
            events.append(RF.ev("BALL_DETECTED", k, fps, 0.7, "bola vista", evidence=dict(img=[round(P[k][0]), round(P[k][1])], ground=[round(float(g[0]), 2), round(float(g[1]), 2)], note="posición en el suelo solo válida si bota")))
    for k in pf[:: max(1, int(fps // player_every))]:
        for d in players[k]:
            if "side" in d:
                events.append(RF.ev("PLAYER_POSITION", k, fps, d["conf"], "persona en pista", player=dict(side=d["side"], slot=d["slot"], track=d.get("tid")), evidence=dict(court=[round(d["g"][0], 2), round(d["g"][1], 2)])))
    cand = RF.candidates(P, courts)
    t_pose = 0.0
    if pose:
        ts = time.time(); feats = PO.measure(path, cand, P, pose); t_pose = time.time() - ts
        for c in cand: c["pose"] = feats.get(c["i"])
    state = {"serve_n": 1}; rallies = []
    for r0, r1, ns in RF.split_rallies(P, fps):
        evs, diag = RF.judge_rally(r0, r1, ns, cand, courts, players_at, fps, doubles, state)
        events += evs; rallies.append(dict(start=r0, end=r1, **diag))
    events.sort(key=lambda e: (e["frame"], e["type"]))
    # tiempo de cada evento: marca de tiempo del vídeo, no fotograma/fps (en vídeos de móvil a fps variable se desvía)
    vfr = bool(ts_ms) and max(ts_ms) > 0
    for e in events:
        if vfr and e["frame"] < len(ts_ms): e["t"] = round(ts_ms[e["frame"]] / 1000, 2)
    drift = round(ts_ms[-1] / 1000 - (n - 1) / fps, 2) if vfr and n > 1 else None
    if drift is not None and abs(drift) > 0.5: warnings.append(f"fps variable: {drift:+.1f} s de desvío al final; los tiempos usan las marcas del vídeo")
    # pruebas: fotograma de cada evento importante
    key = [e for e in events if e["type"] not in ("BALL_DETECTED", "PLAYER_POSITION")]
    cap = cv2.VideoCapture(path)
    for e in key:
        cap.set(cv2.CAP_PROP_POS_FRAMES, e["frame"]); ok, f = cap.read()
        if not ok: continue
        draw(f, e, courts[e["frame"]], P, e["frame"])
        name = f"{e['frame']:06d}_{e['type'].lower()}.jpg"; cv2.imwrite(os.path.join(out_dir, "evidence", name), f, [cv2.IMWRITE_JPEG_QUALITY, 85]); e["evidence_frame"] = f"evidence/{name}"
    cap.release()
    with open(os.path.join(out_dir, "events.jsonl"), "w") as fh:
        for e in events: fh.write(json.dumps(e, ensure_ascii=False) + "\n")
    court_ok = sum(c is not None for c in courts)
    summary = dict(video=os.path.basename(path), frames=n, fps=round(fps, 2), seconds=round(n / fps, 1), doubles=doubles,
                   court_valid_frames=round(court_ok / max(1, n), 2), court_checks_rejected=ct.rejected,
                   ball_frames=round(seen / max(1, n), 2), candidates=len(cand), rallies=rallies,
                   counts={t: sum(e["type"] == t for e in events) for t in sorted({e["type"] for e in events})},
                   players_analyzed=bool(yolo), roster_warnings=len(roster_warn),
                   let_detection="no implementado", warnings=warnings, timestamp_drift_s=drift,
                   runtime_s=round(time.time() - t0, 1), runtime_players_s=round(t_play, 1),
                   pose_analyzed=bool(pose), pose_candidates=sum(bool(c.get('pose')) for c in cand), runtime_pose_s=round(t_pose, 1))
    if roster_warn: summary["roster_warning_example"] = next(iter(roster_warn.values()))
    json.dump(summary, open(os.path.join(out_dir, "summary.json"), "w"), indent=2, ensure_ascii=False)
    if annotate: render(path, os.path.join(out_dir, "annotated.mp4"), courts, P, events, players, fps)
    return summary, events


def draw(f, e, court, P, k):
    if court is not None:
        for (a, b) in C.court_lines(doubles=True):
            p = C.proj(court["Hi"], [a, b]); cv2.line(f, tuple(map(int, p[0])), tuple(map(int, p[1])), (90, 230, 90), 1)
    for j in range(max(0, k - 15), k + 1):
        if P[j]: cv2.circle(f, (int(P[j][0]), int(P[j][1])), 2, (0, 255, 255), -1)
    im = (e.get("evidence") or {}).get("img")
    if im: cv2.circle(f, tuple(im), 16, (0, 0, 255), 3)
    cv2.rectangle(f, (0, 0), (f.shape[1], 34), (20, 20, 20), -1)
    cv2.putText(f, f"{e['type']}  {e['level'].upper()} ({e['conf']})  {e['reason']}"[:110], (8, 23), 0, 0.6, (255, 255, 255), 1, cv2.LINE_AA)


def render(path, out, courts, P, events, players, fps):
    cap = cv2.VideoCapture(path); vw = None; k = 0
    key = [e for e in events if e["type"] not in ("BALL_DETECTED", "PLAYER_POSITION")]
    pf = sorted(players)
    while True:
        ok, f = cap.read()
        if not ok or k >= len(courts): break
        if vw is None: vw = cv2.VideoWriter(out, cv2.VideoWriter_fourcc(*"mp4v"), fps, (f.shape[1], f.shape[0]))
        if courts[k] is not None:
            for (a, b) in C.court_lines(doubles=True):
                p = C.proj(courts[k]["Hi"], [a, b]); cv2.line(f, tuple(map(int, p[0])), tuple(map(int, p[1])), (90, 230, 90), 1)
        if pf:
            j = min(pf, key=lambda x: abs(x - k))
            for d in players[j]:
                x0, y0, x1, y1 = map(int, d["box"]); cv2.rectangle(f, (x0, y0), (x1, y1), (255, 170, 60), 2)
                cv2.putText(f, f"{d.get('side', '?')}/{d.get('slot', '')}", (x0, y0 - 5), 0, 0.5, (255, 170, 60), 1)
        for j in range(max(0, k - 15), k + 1):
            if P[j]: cv2.circle(f, (int(P[j][0]), int(P[j][1])), 3, (0, 255, 255), -1)
        for e in key:
            if 0 <= k - e["frame"] < int(fps):
                im = (e.get("evidence") or {}).get("img")
                if im: cv2.circle(f, tuple(im), 16, (0, 0, 255), 3)
                cv2.rectangle(f, (0, 0), (f.shape[1], 34), (20, 20, 20), -1)
                cv2.putText(f, f"{e['type']} {e['level'].upper()} {e['reason']}"[:100], (8, 23), 0, 0.6, (255, 255, 255), 1, cv2.LINE_AA)
        vw.write(f); k += 1
    if vw: vw.release()
    cap.release()
