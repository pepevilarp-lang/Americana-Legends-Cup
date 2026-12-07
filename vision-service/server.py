"""Servicio de visión para TLC.

POST /jobs            (multipart: video, match, doubles?, calib?)  → {job}
GET  /jobs/{job}      → {status, summary?, events?}
GET  /health
Protegido con la cabecera  X-TLC-Key  (variable de entorno TLC_VISION_KEY).
Pensado para un contenedor con GPU de pago por uso; en CPU funciona, pero lento.
Al terminar, si hay TLC_CALLBACK, avisa a TLC (POST con {match, job, summary}).
"""
import json, os, threading, uuid, urllib.request
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from tlcvision.pipeline import analyze
from tlcvision import cameras as K

app = FastAPI(title="TLC Vision")
DATA = os.environ.get("TLC_DATA", "/data"); YOLO = os.environ.get("TLC_YOLO"); POSE = os.environ.get("TLC_POSE"); CAMS = os.environ.get("TLC_CAMERAS")
JOBS = {}

def _auth(k):
    if os.environ.get("TLC_VISION_KEY") and k != os.environ["TLC_VISION_KEY"]: raise HTTPException(401, "clave")

def _run(job, path, match, doubles, calib):
    out = os.path.join(DATA, job); JOBS[job]["status"] = "running"
    try:
        cam = None
        if calib is None and CAMS:                     # cámara fija registrada → su calibración
            cam, calib, _ = K.identify(CAMS, K.sample(path))
        s, _ = analyze(path, out, doubles=doubles, yolo=YOLO, calib=calib, pose=POSE)
        s["camera"] = cam
        JOBS[job].update(status="done", summary=s)
        cb = os.environ.get("TLC_CALLBACK")
        if cb:
            req = urllib.request.Request(cb, data=json.dumps({"match": match, "job": job, "summary": s}).encode(), headers={"Content-Type": "application/json", "X-TLC-Key": os.environ.get("TLC_VISION_KEY", "")})
            urllib.request.urlopen(req, timeout=20)
    except Exception as e:
        JOBS[job].update(status="error", error=str(e)[:300])

@app.get("/health")
def health(): return {"ok": True, "players": bool(YOLO), "pose": bool(POSE), "cameras": bool(CAMS)}

@app.post("/jobs")
async def create(video: UploadFile = File(...), match: str = Form(...), doubles: bool = Form(False), calib: str = Form(None), x_tlc_key: str = Header(None)):
    _auth(x_tlc_key)
    job = uuid.uuid4().hex[:12]; os.makedirs(os.path.join(DATA, job), exist_ok=True)
    path = os.path.join(DATA, job, "input" + os.path.splitext(video.filename or ".mp4")[1])
    with open(path, "wb") as f:
        while chunk := await video.read(1 << 20): f.write(chunk)
    JOBS[job] = {"status": "queued", "match": match}
    threading.Thread(target=_run, args=(job, path, match, doubles, json.loads(calib) if calib else None), daemon=True).start()
    return {"job": job}

@app.get("/jobs/{job}")
def get(job: str, x_tlc_key: str = Header(None)):
    _auth(x_tlc_key)
    j = JOBS.get(job) or HTTPException(404)
    if isinstance(j, HTTPException): raise j
    out = dict(j)
    if j["status"] == "done":
        out["events"] = [json.loads(l) for l in open(os.path.join(DATA, job, "events.jsonl"))]
    return out
