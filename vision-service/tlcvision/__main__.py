"""CLI:
  python -m tlcvision analyze VIDEO --out DIR [--doubles] [--yolo yolov8n.pt] [--pose yolov8n-pose.pt]
                                    [--calib calib.json | --cameras cameras.json] [--annotate]
  python -m tlcvision register-camera VIDEO --name pista1 --calib calib.json --cameras cameras.json
"""
import argparse, json, sys
from .pipeline import analyze
from . import cameras as K


def main():
    p = argparse.ArgumentParser(prog="tlcvision")
    p.add_argument("cmd", choices=["analyze", "register-camera"])
    p.add_argument("video"); p.add_argument("--out")
    p.add_argument("--doubles", action="store_true", help="partido de dobles (4 jugadores)")
    p.add_argument("--pose", default=None, help="pesos YOLOv8-pose: muñecas/tobillos para separar golpe de bote (AGPL-3.0)")
    p.add_argument("--yolo", default=None, help="pesos YOLOv8 para detectar jugadores (AGPL-3.0)")
    p.add_argument("--calib", default=None, help="JSON con los puntos de calibración de TLC")
    p.add_argument("--cameras", default=None, help="registro de cámaras fijas: reconoce la pista y usa su calibración")
    p.add_argument("--name", default=None, help="nombre de la cámara al registrarla")
    p.add_argument("--max-seconds", type=float, default=0)
    p.add_argument("--annotate", action="store_true")
    a = p.parse_args()
    calib = json.load(open(a.calib)) if a.calib else None
    if a.cmd == "register-camera":
        if not (a.name and calib and a.cameras): p.error("register-camera necesita --name, --calib y --cameras")
        K.register(a.cameras, a.name, K.sample(a.video), calib); print("✓ cámara", a.name, "registrada"); return
    if not a.out: p.error("falta --out")
    cam = None
    if calib is None and a.cameras:
        cam, calib, scores = K.identify(a.cameras, K.sample(a.video))
        print(f"cámara: {cam or 'no reconocida (se calibra sola)'} {json.dumps({k: round(v, 2) for k, v in scores.items()})}", file=sys.stderr)
    s, _ = analyze(a.video, a.out, doubles=a.doubles, yolo=a.yolo, calib=calib, max_seconds=a.max_seconds, annotate=a.annotate, pose=a.pose)
    s["camera"] = cam
    json.dump(s, sys.stdout, indent=2, ensure_ascii=False); print()


if __name__ == "__main__":
    main()
