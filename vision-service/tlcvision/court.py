"""Pista: detección de líneas, homografía imagen↔pista (metros) y filtro de validez.

- Detección clásica (sin modelo): líneas blancas sobre la superficie → 4 laterales + fondo y línea
  de saque del lado de la cámara → homografía por mínimos cuadrados.
- Filtro de validez (idea de Tennis-Vision, utils/court_validity.py, MIT): una línea de verdad está
  pintada MÁS CLARA que el suelo de al lado. Si las líneas proyectadas no caen sobre pintura, la
  pista se rechaza y no se mide nada con ella.
- También acepta una calibración manual (6 puntos de TLC) para cámaras fijas.
"""
from __future__ import annotations
import cv2
import numpy as np

W_D, W_S, LEN = 10.97, 8.23, 23.77
NET = LEN / 2
SB = 11.885 - 6.40
AL = (W_D - W_S) / 2
MIN_LINE_SUPPORT = 0.60          # fracción de muestras de línea sobre pintura (medido: pistas buenas 0,84–0,93; malas 0,29–0,35)

CALIB_POINTS = {  # mismos 6 puntos que la calibración de la app
    "bl": (AL, 0), "br": (AL + W_S, 0), "sl": (AL, SB), "sr": (AL + W_S, SB), "fl": (AL, LEN), "fr": (AL + W_S, LEN),
}


def court_lines(doubles: bool = True):
    L = [((AL, 0), (AL + W_S, 0)), ((AL, LEN), (AL + W_S, LEN)), ((AL, 0), (AL, LEN)), ((AL + W_S, 0), (AL + W_S, LEN)),
         ((AL, SB), (AL + W_S, SB)), ((AL, LEN - SB), (AL + W_S, LEN - SB)), ((W_D / 2, SB), (W_D / 2, LEN - SB))]
    if doubles:
        L += [((0, 0), (0, LEN)), ((W_D, 0), (W_D, LEN)), ((0, 0), (AL, 0)), ((AL + W_S, 0), (W_D, 0)), ((0, LEN), (AL, LEN)), ((AL + W_S, LEN), (W_D, LEN))]
    return L


def white_mask(img):
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    return cv2.inRange(hsv, (0, 0, 170), (180, 140, 255))


def _segments(mask):
    ls = cv2.HoughLinesP(mask, 1, np.pi / 720, 40, minLineLength=40, maxLineGap=15)
    return [] if ls is None else np.array(ls).reshape(-1, 4).astype(float)


def _xl(g, y):
    return g["a"] * y + g["b"]


def detect(img):
    """Devuelve {H, Hi, base, svc, support} o None si no encuentra una pista creíble."""
    h, w = img.shape[:2]
    m = white_mask(img)
    m[: int(h * 0.15)] = 0
    sl = []
    for x1, y1, x2, y2 in _segments(m):
        dx, dy = x2 - x1, y2 - y1
        if abs(dy) > abs(dx) * 0.2:
            a = dx / dy
            sl.append((a, x1 - a * y1, float(np.hypot(dx, dy))))
    yr = h * 0.6
    G = []
    for x, a, b, L in sorted((a * yr + b, a, b, L) for a, b, L in sl):
        if G and abs(G[-1]["x"] - x) < 14 and abs(G[-1]["a"] - a) < 0.25:
            g = G[-1]; t = g["L"] + L
            g["a"] = (g["a"] * g["L"] + a * L) / t; g["b"] = (g["b"] * g["L"] + b * L) / t; g["x"] = (g["x"] * g["L"] + x * L) / t; g["L"] = t
        else:
            G.append(dict(x=x, a=a, b=b, L=L))
    G = [g for g in G if g["L"] > w * 0.08]
    Lft = sorted(sorted([g for g in G if -2.6 < g["a"] < -0.7], key=lambda g: -g["L"])[:2], key=lambda g: g["x"])
    Rgt = sorted(sorted([g for g in G if 0.7 < g["a"] < 2.6], key=lambda g: -g["L"])[:2], key=lambda g: g["x"])
    if len(Lft) < 2 or len(Rgt) < 2:
        return None
    Li, Ri = Lft[-1], Rgt[0]
    ys = np.arange(int(h * 0.12), h)
    prof = []
    for y in ys:
        x0, x1 = max(int(_xl(Li, y)) + 4, 0), min(int(_xl(Ri, y)) - 4, w - 1)
        prof.append(0 if x1 - x0 < 20 else m[max(0, y - 1): y + 2, x0:x1].max(0).mean() / 255)
    prof = np.array(prof)
    pk = [int(ys[i]) for i in range(1, len(prof) - 1) if prof[i] > 0.28 and prof[i] >= prof[i - 1] and prof[i] >= prof[i + 1]]
    P = []
    for y in pk:
        if P and y - P[-1] < 6:
            if prof[y - ys[0]] > prof[P[-1] - ys[0]]: P[-1] = y
            continue
        P.append(y)
    strong = [y for y in P if prof[y - ys[0]] > 0.6]
    if not strong:
        return None
    base = max(strong)
    cand = [y for y in P if base - y > 60]
    if not cand:
        return None
    svc = max(cand)
    src = [(_xl(Li, base), base), (_xl(Ri, base), base), (_xl(Li, svc), svc), (_xl(Ri, svc), svc)]
    dst = [(AL, 0), (AL + W_S, 0), (AL, SB), (AL + W_S, SB)]
    if len(Lft) == 2 and len(Rgt) == 2:   # con las líneas de dobles, dos puntos más
        src += [(_xl(Lft[0], base), base), (_xl(Rgt[1], base), base)]; dst += [(0, 0), (W_D, 0)]
    return from_points(img, src, dst)


def from_points(img, src, dst):
    H, _ = cv2.findHomography(np.float32(src), np.float32(dst))
    if H is None:
        return None
    Hi = np.linalg.inv(H)
    far = proj(Hi, [(W_D / 2, LEN)])[0][1]; net = proj(Hi, [(W_D / 2, NET)])[0][1]
    svc = proj(Hi, [(W_D / 2, SB)])[0][1]; base = proj(Hi, [(W_D / 2, 0)])[0][1]
    if not (far < net < svc < base):
        return None
    sup = line_support(img, Hi)
    return dict(H=H, Hi=Hi, base=base, svc=svc, far=far, support=sup, ok=sup >= MIN_LINE_SUPPORT)


def from_calibration(img, taps: dict):
    """taps: {"bl": [x,y], ...} (solo los puntos visibles, mínimo 4)."""
    keys = [k for k in CALIB_POINTS if taps.get(k)]
    if len(keys) < 4:
        return None
    return from_points(img, [taps[k] for k in keys], [CALIB_POINTS[k] for k in keys])


def proj(H, pts):
    return cv2.perspectiveTransform(np.float32(pts).reshape(-1, 1, 2), H).reshape(-1, 2)


def line_support(img, Hi, step_m=0.25, off=4, margin=6):
    """Fracción de puntos de las líneas proyectadas que son más claros que el suelo a ambos lados."""
    g = cv2.GaussianBlur(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), (3, 3), 0).astype(int)
    h, w = g.shape
    tot = ok = 0
    for (x0, y0), (x1, y1) in court_lines(doubles=False):
        n = max(2, int(np.hypot(x1 - x0, y1 - y0) / step_m))
        pts = proj(Hi, [(x0 + (x1 - x0) * t / n, y0 + (y1 - y0) * t / n) for t in range(n + 1)])
        a, b = proj(Hi, [(x0, y0)])[0], proj(Hi, [(x1, y1)])[0]
        d = np.array([b[1] - a[1], a[0] - b[0]], float); d /= (np.linalg.norm(d) or 1)
        for px, py in pts:
            q1 = (px + d[0] * off, py + d[1] * off); q2 = (px - d[0] * off, py - d[1] * off)
            if not all(0 <= int(v[0]) < w and 0 <= int(v[1]) < h for v in ((px, py), q1, q2)):
                continue
            tot += 1
            c = g[int(py), int(px)]
            if c > g[int(q1[1]), int(q1[0])] + margin and c > g[int(q2[1]), int(q2[0])] + margin:
                ok += 1
            else:   # la línea mide 1–3 px: se mira también un píxel al lado
                c2 = max(g[min(h - 1, int(py) + 1), int(px)], g[max(0, int(py) - 1), int(px)])
                if c2 > g[int(q1[1]), int(q1[0])] + margin and c2 > g[int(q2[1]), int(q2[0])] + margin: ok += 1
    return ok / tot if tot else 0.0


class CourtTracker:
    """Pista a lo largo del vídeo: se recalcula cada `every` fotogramas, se descartan saltos y pistas no válidas."""

    def __init__(self, every=3, calib=None, stale=30):
        self.every, self.calib, self.cur, self.rejected, self.n, self.last_ok, self.stale = every, calib, None, 0, 0, -10**9, stale

    def update(self, i, img):
        if i % self.every == 0:
            self.n += 1
            R = from_calibration(img, self.calib) if self.calib else detect(img)
            if R and R["ok"] and (self.cur is None or abs(R["base"] - self.cur["base"]) < 35 or i - self.last_ok > self.stale):
                self.cur, self.last_ok = R, i
            else:
                self.rejected += 1
        # si la pista lleva un rato sin confirmarse (la cámara se ha movido), no se mide nada con ella
        return self.cur if i - self.last_ok <= self.stale else None
