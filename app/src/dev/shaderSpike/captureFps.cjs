module.exports = canvas => canvas.evaluate(async c => {
  const stream = c.captureStream(60), v = document.createElement('video');
  v.muted = true; v.srcObject = stream; await v.play();
  const start = performance.now(); let frames = 0, first, last;
  const seen = (_t, meta) => { first ??= meta.presentedFrames; last = meta.presentedFrames; frames++; v.requestVideoFrameCallback(seen) };
  v.requestVideoFrameCallback(seen);
  await new Promise(r => setTimeout(r, 5000));
  const dt = performance.now() - start;
  stream.getTracks().forEach(t => t.stop()); v.pause(); v.srcObject = null;
  return { width: c.width, height: c.height, frames, elapsed: dt, fps: frames ? 1000 * (last - first + 1) / dt : 0 };
});
