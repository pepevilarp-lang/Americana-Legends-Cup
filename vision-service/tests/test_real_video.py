"""Prueba con VÍDEO REAL (no simulado). Uso: TLC_VIDEO=ruta.mp4 PYTHONPATH=. python3 tests/test_real_video.py
Comprueba el formato de los eventos y que el sistema no da un ganador sin pruebas."""
import json, os, sys, tempfile
from tlcvision.pipeline import analyze

TYPES = {"BALL_DETECTED", "PLAYER_POSITION", "RACKET_CONTACT", "BALL_BOUNCE", "BALL_OUT", "FIRST_SERVE_FAULT", "SECOND_SERVE_FAULT", "LET", "POINT_WINNER", "UNKNOWN"}

def check(video, yolo=None):
    out = tempfile.mkdtemp()
    s, evs = analyze(video, out, yolo=yolo, log=lambda *a: None)
    lines = [json.loads(l) for l in open(os.path.join(out, "events.jsonl"))]
    assert len(lines) == len(evs)
    for e in lines:
        assert e["type"] in TYPES, e["type"]
        assert {"frame", "t", "conf", "level", "reason"} <= set(e), e
        assert 0 <= e["conf"] <= 1 and e["level"] in ("alta", "media", "baja")
        if e["type"] == "POINT_WINNER":
            assert e["level"] in ("alta", "media") and e.get("side") in ("near", "far"), "ganador sin confianza o sin lado"
        if e["type"] == "LET": raise AssertionError("LET no está implementado: no debería emitirse")
    assert s["frames"] > 0 and 0 <= s["ball_frames"] <= 1
    return s

if __name__ == "__main__":
    v = os.environ.get("TLC_VIDEO") or (sys.argv[1] if len(sys.argv) > 1 else None)
    if not v: print("Falta TLC_VIDEO"); sys.exit(0)
    s = check(v, os.environ.get("TLC_YOLO"))
    print("✓ vídeo real", os.path.basename(v), {k: s[k] for k in ("frames", "ball_frames", "counts")})
