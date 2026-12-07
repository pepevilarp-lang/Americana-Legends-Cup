/* Prueba la visión con un vídeo REAL (no simulado), igual que en el móvil (640×360, ajuste a las líneas,
   búsqueda cerca de la previsión): node tests/ai-vision-video.js video.mp4 '[[x,y]|null ×6, en 1024×576]' [salida.json]
   Decodifica con ffmpeg y pasa cada fotograma por el mismo código que corre en el móvil. */
const { spawn } = require("child_process");
const V = require("../ai-vision.js");
const [, , file, tapsJson, outFile] = process.argv;
const W = 640, H = 360, FR = W * H * 4, k = W / 1024;
let calib = V.calibrate(JSON.parse(tapsJson).map(p => (p ? [p[0] * k, p[1] * k] : null)));
if (!calib) { console.error("calibración inválida"); process.exit(1); }
const det = new V.BallDetector({ calib, scale: W / 1024 }), tr = new V.Tracker();
let ev = null;
const ff = spawn("ffmpeg", ["-v", "error", "-i", file, "-vf", `scale=${W}:${H}`, "-f", "rawvideo", "-pix_fmt", "rgba", "-"]);
let buf = Buffer.alloc(0), i = 0, seen = 0, cands = 0; const track = [];
const t0 = Date.now();
ff.stdout.on("data", d => {
  buf = Buffer.concat([buf, d]);
  while (buf.length >= FR) {
    const data = new Uint8ClampedArray(buf.buffer.slice(buf.byteOffset, buf.byteOffset + FR)); buf = buf.subarray(FR);
    const img = { data, width: W, height: H };
    if (i === 0) { const r = V.refineCalib(calib, img); if (r) { calib = r; det.calib = r; } ev = new V.EventDetector(calib); }
    const c = det.process(img, tr.predict(i)); cands += c.length;
    const p = tr.push(i, c); if (p) seen++; track.push(p);
    ev.push(p); i++;
  }
});
ff.on("close", () => {
  const ms = (Date.now() - t0) / i;
  const out = { frames: i, withBall: seen, coverage: +(seen / i).toFixed(2), candidates: cands, msPerFrame: +ms.toFixed(1), refined: !!calib.refined, lineSupport: calib.support || null,
    events: ev.events.map(e => ({ i: e.i, kind: e.kind, x: Math.round(e.x), y: Math.round(e.y), g: e.g.map(v => +v.toFixed(2)) })), track };
  console.log(JSON.stringify({ ...out, track: undefined, events: out.events.length }));
  if (outFile) require("fs").writeFileSync(outFile, JSON.stringify(out));
});
