"""CLI:  python -m tlcvision analyze VIDEO --out DIR [--doubles] [--yolo models/yolov8n.pt] [--calib calib.json] [--annotate]"""
import argparse, json, sys
from .pipeline import analyze


def main():
    p = argparse.ArgumentParser(prog="tlcvision")
    p.add_argument("cmd", choices=["analyze"])
    p.add_argument("video"); p.add_argument("--out", required=True)
    p.add_argument("--doubles", action="store_true", help="partido de dobles (4 jugadores)")
    p.add_argument("--yolo", default=None, help="pesos YOLOv8 para detectar jugadores (AGPL-3.0)")
    p.add_argument("--calib", default=None, help="JSON con los puntos de calibración de TLC (cámara fija)")
    p.add_argument("--max-seconds", type=float, default=0)
    p.add_argument("--annotate", action="store_true")
    a = p.parse_args()
    calib = json.load(open(a.calib)) if a.calib else None
    s, _ = analyze(a.video, a.out, doubles=a.doubles, yolo=a.yolo, calib=calib, max_seconds=a.max_seconds, annotate=a.annotate)
    json.dump(s, sys.stdout, indent=2, ensure_ascii=False); print()


if __name__ == "__main__":
    main()
