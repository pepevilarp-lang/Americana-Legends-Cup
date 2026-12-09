/* Calibración automática en segundo plano: tarda 2–4 s y así la cámara no se congela. */
importScripts("ai-vision.js");
self.onmessage = e => {
  let c = null;
  try { c = self.TLCVision.autoCalib(e.data); } catch (err) { c = null; }
  self.postMessage(c ? { H: c.H, Hi: c.Hi, farY: c.farY, err: 0, taps: [], refined: true, support: c.support, cover: c.cover, points: c.points, auto: true } : null);
};
