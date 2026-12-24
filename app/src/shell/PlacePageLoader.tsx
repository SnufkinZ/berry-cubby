import type { ComponentProps } from 'react';

type Page = typeof import('./PlacePage').PlacePage;

export function PlacePage(props: ComponentProps<Page>) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- load native Skia only for a page that is drawn
  const Drawn = (require('./PlacePage') as typeof import('./PlacePage')).PlacePage;
  return <Drawn {...props} />;
}
