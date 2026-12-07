"""Cámaras fijas: calibrar una vez por pista y reconocerla sola en cada vídeo.

Idea (no código) de AggieSportsAnalytics/CourtCheck, que no tiene licencia publicada:
identificar la cámara comparando el fondo con una miniatura guardada (correlación normalizada)
y reutilizar su calibración. Con cámaras fijas en el club, nadie tiene que tocar las esquinas.

Registro: cameras.json  {nombre: {"thumb": [...], "calib": {...}}}
Si la mejor coincidencia no es clara (baja o muy cerca de la segunda) devuelve None
y el vídeo se calibra como siempre: nunca se usa la calibración de otra pista por error.
"""
from __future__ import annotations
import json, os
import cv2
import numpy as np

SIZE = (96, 54)
MIN_SCORE = 0.80       # correlación mínima para aceptar la cámara
MIN_MARGIN = 0.05      # ventaja mínima sobre la segunda


def signature(frame):
    g = cv2.cvtColor(cv2.resize(frame, SIZE, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY).astype(np.float32)
    g = cv2.GaussianBlur(g, (3, 3), 0)
    g -= g.mean(); n = float(np.linalg.norm(g))
    return g / n if n > 1e-6 else g


def median_signature(frames):
    """Mediana de varias miniaturas: quita a los jugadores y la bola, deja el fondo."""
    return signature(np.median(np.stack(frames), axis=0).astype(np.uint8))


def sample(path, k=7):
    cap = cv2.VideoCapture(path); n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0); out = []
    for j in range(k):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int((j + 0.5) * n / k)); ok, f = cap.read()
        if ok: out.append(f)
    cap.release(); return out


def load(reg_path):
    return json.load(open(reg_path)) if os.path.exists(reg_path) else {}


def register(reg_path, name, frames, calib):
    reg = load(reg_path)
    reg[name] = dict(thumb=median_signature(frames).round(5).tolist(), calib=calib)
    json.dump(reg, open(reg_path, "w")); return reg[name]


def identify(reg_path, frames):
    """(nombre, calib, puntuaciones) o (None, None, puntuaciones) si no hay coincidencia clara."""
    reg = load(reg_path)
    if not reg or not frames: return None, None, {}
    s = median_signature(frames)
    scores = {k: float((np.array(v["thumb"], np.float32) * s).sum()) for k, v in reg.items()}
    best = sorted(scores.items(), key=lambda kv: -kv[1])
    top, second = best[0][1], (best[1][1] if len(best) > 1 else -1.0)
    if top < MIN_SCORE or top - second < MIN_MARGIN: return None, None, scores
    return best[0][0], reg[best[0][0]]["calib"], scores
