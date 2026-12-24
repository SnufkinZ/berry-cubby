export function WorldPage() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- load native Skia only when the prototype is shown
  const Page = require('./WorldPage').default as typeof import('./WorldPage').default;
  return <Page />;
}
