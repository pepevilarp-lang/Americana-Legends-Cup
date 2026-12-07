"""Bola: candidatos por color + movimiento (con compensación del movimiento de la cámara),
y trayectoria global por tramos coherentes (programación dinámica sobre el clip).

Es un detector clásico, sin pesos de terceros (licencia limpia). Hay un punto de enganche
(`BallModel`) para un TrackNet entrenado con nuestros vídeos cuando exista.
"""
from __future__ import annotations
import bisect
import cv2
import numpy as np
from .court import proj, W_D, LEN, AL, W_S, SB


def align(src, dst):
    """Lleva `src` a la posición de `dst` (la cámara se mueve un poco)."""
    a = cv2.cvtColor(src, cv2.COLOR_BGR2GRAY); b = cv2.cvtColor(dst, cv2.COLOR_BGR2GRAY)
    p = cv2.goodFeaturesToTrack(a, 400, 0.01, 8)
    if p is None:
        return src
    q, st, _ = cv2.calcOpticalFlowPyrLK(a, b, p, None)
    ok = st.reshape(-1) == 1
    if ok.sum() < 20:
        return src
    M, _ = cv2.estimateAffinePartial2D(p[ok], q[ok], method=cv2.RANSAC, ransacReprojThreshold=2)
    return src if M is None else cv2.warpAffine(src, M, (dst.shape[1], dst.shape[0]), borderMode=cv2.BORDER_REPLICATE)


def on_line(court, x, y):
    c = proj(court["H"], [(x, y)])[0]; t = 0.09 * (1 + max(c[1], 0) / 8)
    xs, ys = [0, AL, W_D / 2, AL + W_S, W_D], [0, SB, LEN - SB, LEN]
    return (-0.3 <= c[1] <= LEN + 0.3 and any(abs(c[0] - v) < t for v in xs)) or (-0.3 <= c[0] <= W_D + 0.3 and any(abs(c[1] - v) < t for v in ys))


def candidates(prev, cur, nxt, court=None, scale=1.0):
    prev = align(prev, cur); nxt = align(nxt, cur)
    hsv = cv2.cvtColor(cur, cv2.COLOR_BGR2HSV)
    col = cv2.inRange(hsv, (13, 80, 165), (42, 255, 255))
    g = lambda f: cv2.GaussianBlur(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY), (3, 3), 0)
    gc = g(cur)
    mot = ((cv2.absdiff(gc, g(prev)) > 14) & (cv2.absdiff(gc, g(nxt)) > 14)).astype(np.uint8) * 255
    mot = cv2.dilate(mot, np.ones((3, 3), np.uint8))
    n, lab, st, cen = cv2.connectedComponentsWithStats(cv2.bitwise_and(col, mot))
    out = []
    for i in range(1, n):
        a, w, h = st[i, cv2.CC_STAT_AREA], st[i, 2], st[i, 3]
        if 2 <= a <= 160 * scale * scale and max(w, h) <= 22 * scale and max(w, h) / max(1, min(w, h)) < 4.5:
            x, y = float(cen[i][0]), float(cen[i][1])
            if court is not None:
                c = proj(court["H"], [(x, y)])[0]
                if not (-4 < c[0] < W_D + 4 and -6 < c[1] < LEN + 8 and y > court["far"] - 160 * scale): continue
                if on_line(court, x, y): continue
            out.append((x, y, int(a)))
    return out


class Tracklets:
    def __init__(self):
        self.active, self.done = [], []

    def push(self, i, cs):
        used, nxt = set(), []
        for t in self.active:
            li, lp = t["pts"][-1]; v = t.get("v"); dt = i - li
            pred = (lp[0] + (v[0] * dt if v else 0), lp[1] + (v[1] * dt if v else 0))
            best = None
            for k, c in enumerate(cs):
                if k in used: continue
                d = float(np.hypot(c[0] - pred[0], c[1] - pred[1]))
                if d < (30 if v else 70) + 12 * dt and (best is None or d < best[0]): best = (d, k)
            if best:
                c = cs[best[1]]; nv = ((c[0] - lp[0]) / dt, (c[1] - lp[1]) / dt)
                if v and np.hypot(nv[0] - v[0], nv[1] - v[1]) > max(14, 1.6 * np.hypot(*v)):
                    (nxt if i - li <= 4 else self.done).append(t); continue
                used.add(best[1]); t["v"] = nv; t["pts"].append((i, (c[0], c[1]))); nxt.append(t)
            elif i - li <= 4: nxt.append(t)
            else: self.done.append(t)
        for k, c in enumerate(cs):
            if k not in used: nxt.append({"pts": [(i, (c[0], c[1]))]})
        self.active = nxt

    def finish(self, minlen=5):
        return [t for t in self.done + self.active if len(t["pts"]) >= minlen]


def best_path(T, n):
    """Elige tramos sin solaparse que cubran más fotogramas (programación dinámica)."""
    T = sorted(T, key=lambda t: t["pts"][-1][0]); end = [t["pts"][-1][0] for t in T]
    dp = [0] * (len(T) + 1); ch = [None] * (len(T) + 1)
    for j, t in enumerate(T, 1):
        p = bisect.bisect_left(end, t["pts"][0][0]); take = dp[p] + len(t["pts"])
        if take > dp[j - 1]: dp[j], ch[j] = take, ("t", p)
        else: dp[j], ch[j] = dp[j - 1], ("s", j - 1)
    P = [None] * n; j = len(T)
    while j > 0:
        if ch[j][0] == "t":
            for i, p in T[j - 1]["pts"]: P[i] = p
            j = ch[j][1]
        else: j = ch[j][1]
    return P


def interpolate(P, maxgap=6):
    P = list(P); idx = [i for i, p in enumerate(P) if p]
    for a, b in zip(idx, idx[1:]):
        if 1 < b - a <= maxgap:
            for i in range(a + 1, b):
                t = (i - a) / (b - a); P[i] = (P[a][0] * (1 - t) + P[b][0] * t, P[a][1] * (1 - t) + P[b][1] * t)
    return P


class BallModel:
    """Enganche para un detector neuronal propio (TrackNet entrenado con vídeos de TLC). No incluido."""
    available = False
