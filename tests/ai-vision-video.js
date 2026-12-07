/* Prueba la visión con un vídeo REAL (no simulado): node tests/ai-vision-video.js video.mp4 '[[x,y]×4]' [salida.json]
   Decodifica con ffmpeg y pasa cada fotograma por el mismo código que corre en el móvil. */
const { spawn } = require("child_process");
const V = require("../ai-vision.js");
const [, , file, tapsJson, outFile] = process.argv;
const W = 1024, H = 576, FR = W * H * 4;
const calib = V.calibrate(JSON.parse(tapsJson));
if (!calib) { console.error("calibración inválida"); process.exit(1); }
const det = new V.BallDetector({ calib }), tr = new V.Tracker(), ev = new V.EventDetector(calib);
const ff = spawn("ffmpeg", ["-v", "error", "-i", file, "-vf", `scale=${W}:${H}`, "-f", "rawvideo", "-pix_fmt", "rgba", "-"]);
let buf = Buffer.alloc(0), i = 0, seen = 0, cands = 0; const track = [];
const t0 = Date.now();
ff.stdout.on("data", d => {
  buf = Buffer.concat([buf, d]);
  while (buf.length >= FR) {
    const data = new Uint8ClampedArray(buf.buffer.slice(buf.byteOffset, buf.byteOffset + FR)); buf = buf.subarray(FR);
    const c = det.process({ data, width: W, height: H }); cands += c.length;
    const p = tr.push(i, c); if (p) seen++; track.push(p);
    ev.push(p); i++;
  }
});
ff.on("close", () => {
  const ms = (Date.now() - t0) / i;
  const out = { frames: i, withBall: seen, coverage: +(seen / i).toFixed(2), candidates: cands, msPerFrame: +ms.toFixed(1), events: ev.events.map(e => ({ i: e.i, kind: e.kind, x: Math.round(e.x), y: Math.round(e.y), g: e.g.map(v => +v.toFixed(2)) })), track };
  console.log(JSON.stringify({ ...out, track: undefined, events: out.events.length }));
  if (outFile) require("fs").writeFileSync(outFile, JSON.stringify(out));
});
