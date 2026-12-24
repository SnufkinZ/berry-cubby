export function HomeScreen() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- load native Skia only when her home is shown
  const Screen = require('./HomeScreen').default as typeof import('./HomeScreen').default;
  return <Screen />;
}
