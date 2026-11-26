/** Coalesce geometry on the JS frame clock. The UI worklet publishes light as each input arrives. */
export function frameCellCommit(move: (x: number, y: number) => void) {
  let frame: number | null = null;
  let x = 0;
  let y = 0;
  return {
    push(cellX: number, cellY: number) {
      x = cellX;
      y = cellY;
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        move(x, y);
      });
    },
    cancel() {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
    },
  };
}
