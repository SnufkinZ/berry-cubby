import type { BlockPageProps } from './BlockPage';

export function BlockPageLoader(props: BlockPageProps) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- load native Skia only for a block page
  const Page = require('./BlockPage').default as typeof import('./BlockPage').default;
  return <Page {...props} />;
}
