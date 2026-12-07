"""Jugadores: personas detectadas (YOLOv8n, AGPL-3.0 — ver licencias), seguidas por cercanía,
y asignadas a lado de pista (cerca/lejos) y, en dobles, a izquierda/derecha.
Si en un lado no hay el número de jugadores esperado, lo dice (no lo inventa)."""
from __future__ import annotations
import numpy as np
from .court import proj, W_D, LEN, NET

_model = None


def detector(path):
    global _model
    if _model is None:
        from ultralytics import YOLO   # opcional: sin ultralytics no hay jugadores
        _model = YOLO(path)
    return _model


def detect(img, path, court, imgsz=960):
    r = detector(path).predict(img, imgsz=imgsz, classes=[0], conf=0.25, verbose=False)[0]
    out = []
    for b in r.boxes:
        x0, y0, x1, y1 = [float(v) for v in b.xyxy[0].tolist()]
        feet = ((x0 + x1) / 2, y1)
        g = proj(court["H"], [feet])[0] if court is not None else (None, None)
        # solo personas dentro de la zona de juego (pista ± 5 m al fondo, ± 3 m al lado)
        if court is not None and not (-3 < g[0] < W_D + 3 and -6 < g[1] < LEN + 6): continue
        out.append(dict(box=(x0, y0, x1, y1), feet=feet, g=(float(g[0]), float(g[1])) if g[0] is not None else None, conf=float(b.conf)))
    return out


class PlayerTracker:
    def __init__(self, doubles=False):
        self.doubles, self.tracks, self.nid = doubles, {}, 0

    def update(self, i, dets):
        assigned = {}
        for d in sorted(dets, key=lambda d: -d["conf"]):
            best = None
            for tid, t in self.tracks.items():
                if tid in assigned.values() or i - t["i"] > 30: continue
                dist = np.hypot(d["feet"][0] - t["feet"][0], d["feet"][1] - t["feet"][1])
                if dist < 90 and (best is None or dist < best[0]): best = (dist, tid)
            tid = best[1] if best else self._new()
            n = self.tracks[tid]["n"] + 1 if tid in self.tracks else 1
            self.tracks[tid] = dict(i=i, feet=d["feet"], g=d["g"], box=d["box"], n=n); assigned[id(d)] = tid; d["tid"] = tid
        return dets

    def _new(self):
        self.nid += 1; return self.nid

    def roster(self, dets):
        """Lado y posición de cada persona en este fotograma, y aviso si el número no cuadra."""
        exp = 2 if self.doubles else 1
        near = [d for d in dets if d["g"] and d["g"][1] < NET]; far = [d for d in dets if d["g"] and d["g"][1] >= NET]
        if not self.doubles:
            # Individuales: un jugador por lado. Si hay más personas (recogepelotas, gente en la pista de al lado,
            # el que pasa), se queda la que lleva más tiempo seguida dentro de la pista; el resto no cuenta.
            from .court import AL, W_S
            def keep(L):
                if len(L) <= 1: return L, []
                inside = lambda d: AL - 1.5 <= d["g"][0] <= AL + W_S + 1.5
                L = sorted(L, key=lambda d: (not inside(d), -self.tracks.get(d.get("tid"), {}).get("n", 0), -d["conf"]))
                for d in L[1:]: d["extra"] = True
                return L[:1], L[1:]
            near, xn = keep(near); far, xf = keep(far)
        for side, L in (("near", near), ("far", far)):
            L.sort(key=lambda d: d["g"][0])
            for k, d in enumerate(L):
                d["side"] = side
                d["slot"] = (("izq", "der")[k] if len(L) == 2 else "solo") if self.doubles else "solo"
        warn = []
        if not self.doubles and any(d.get("extra") for d in dets): warn.append("había más de una persona en un lado: se sigue solo al jugador")
        if len(near) != exp: warn.append(f"lado cámara: {len(near)} persona(s), se esperaban {exp}")
        if len(far) != exp: warn.append(f"lado contrario: {len(far)} persona(s), se esperaban {exp}")
        return near, far, warn
