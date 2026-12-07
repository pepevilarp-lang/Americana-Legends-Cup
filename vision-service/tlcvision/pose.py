"""Pruebas de golpe con la postura (muñecas y tobillos) en los fotogramas candidatos.

Idea tomada de philippdubach/tennis-vision (MIT, `events/hit_detector.py`): un golpe es
velocidad de muñeca × bola cerca de la muñeca × cambio de dirección. Aquí la usamos solo
para separar golpe de bote junto al jugador, que es donde más fallábamos:
  - golpe: la bola está a la altura de una muñeca que se mueve rápido;
  - bote:  la bola está a la altura de los tobillos y lejos de las muñecas.

Modelo: YOLOv8n-pose (Ultralytics, AGPL-3.0, la misma licencia que el detector de personas).
Solo se ejecuta en ±2 fotogramas de cada candidato, no en todo el vídeo.
Si no hay persona o la postura no es fiable, devuelve None: el árbitro decide sin ella.
"""
from __future__ import annotations
import math
import cv2
import numpy as np

L_WR, R_WR, L_AN, R_AN = 9, 10, 15, 16
KP_MIN = 0.35          # confianza mínima de un punto del cuerpo
OFF = (-2, 0, 2)       # fotogramas alrededor del candidato

_model = None


def model(path):
    global _model
    if _model is None:
        from ultralytics import YOLO
        _model = YOLO(path)
    return _model


def _people(img, path, imgsz):
    r = model(path).predict(img, imgsz=imgsz, conf=0.25, verbose=False)[0]
    out = []
    if r.keypoints is None: return out
    for b, k in zip(r.boxes, r.keypoints.data):
        out.append(dict(box=[float(v) for v in b.xyxy[0].tolist()], kp=k.cpu().numpy()))
    return out


def _nearest(people, xy):
    best = None
    for p in people:
        x0, y0, x1, y1 = p["box"]; h = max(1.0, y1 - y0)
        dx = max(x0 - xy[0], 0, xy[0] - x1); dy = max(y0 - xy[1], 0, xy[1] - y1)
        d = math.hypot(dx, dy) / h
        if best is None or d < best[0]: best = (d, p)
    return best


def _pts(p, idx):
    return [p["kp"][j][:2] for j in idx if p["kp"][j][2] >= KP_MIN]


def measure(path, cand, P, pose_path, imgsz=960):
    """{frame: rasgos} para cada candidato. Lee el vídeo una vez, en orden."""
    want = {}
    for c in cand:
        for o in OFF: want.setdefault(c["i"] + o, []).append(c["i"])
    if not want: return {}
    cap = cv2.VideoCapture(path); seen, i = {}, 0
    last = max(want)
    while i <= last:
        ok, f = cap.read()
        if not ok: break
        if i in want: seen[i] = _people(f, pose_path, imgsz)
        i += 1
    cap.release()
    out = {}
    for c in cand:
        k = c["i"]; ball = (c["x"], c["y"])
        if k not in seen: continue
        n = _nearest(seen[k], ball)
        if not n or n[0] > 0.6: continue           # nadie al alcance: la postura no aporta
        d_box, p = n; h = max(1.0, p["box"][3] - p["box"][1])
        wr, an = _pts(p, (L_WR, R_WR)), _pts(p, (L_AN, R_AN))
        if not wr: continue
        d_wr = min(math.hypot(w[0] - ball[0], w[1] - ball[1]) for w in wr) / h
        # velocidad de la muñeca: misma persona (la más cercana a la bola) en k-2 y k+2
        sp = None
        a, b = seen.get(k - 2), seen.get(k + 2)
        if a and b and P[k - 2] and P[k + 2]:
            na, nb = _nearest(a, P[k - 2]), _nearest(b, P[k + 2])
            if na and nb and na[0] < 0.8 and nb[0] < 0.8:
                wa, wb = _pts(na[1], (L_WR, R_WR)), _pts(nb[1], (L_WR, R_WR))
                if wa and wb:
                    sp = max(math.hypot(x[0] - y[0], x[1] - y[1]) for x in wa for y in wb) / h / 4.0
        ankle = float(np.mean([q[1] for q in an])) if an else p["box"][3]
        out[k] = dict(d_box=round(d_box, 2), d_wrist=round(d_wr, 2), wrist_speed=None if sp is None else round(sp, 3),
                      ball_above_ankle=round((ankle - ball[1]) / h, 2))
    return out


def logit(f):
    """Aporte de la postura a la probabilidad de golpe (en logit). 0 si no hay datos.

    Calibrado a ojo con 12 candidatos de dos clips (v3, v4): es una regla prudente, no un modelo.
    Solo sube la confianza con muñeca RÁPIDA cerca de la bola; bola en la mano con la muñeca
    quieta (botar la bola antes de sacar, recogerla) la baja. Bola cerca de la muñeca por sí sola
    no prueba nada: así fallaba la primera versión."""
    if not f: return 0.0
    s, d, v = 0.0, f["d_wrist"], f["wrist_speed"]
    if v is not None:
        if d < 0.5 and v > 0.1: s += 1.0                 # brazo en plena aceleración junto a la bola
        elif d < 0.3 and v < 0.05: s -= 1.5              # bola en la mano, sin swing
    if d > 0.6: s -= 0.6
    if f["ball_above_ankle"] < 0.12 and d > 0.35: s -= 1.4     # a ras de suelo y sin muñeca: bote
    return s
