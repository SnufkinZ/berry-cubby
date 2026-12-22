export function SurfaceTrial() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- load native Skia only when the comparison is shown
  const Trial = require('./SurfaceTrial').default as typeof import('./SurfaceTrial').default;
  return <Trial />;
}
