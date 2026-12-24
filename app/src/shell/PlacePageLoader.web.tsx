import type { ComponentProps } from 'react';

import { drawnWith } from '../render/blocks/SkiaGate';

type Page = typeof import('./PlacePage').PlacePage;

export const PlacePage = drawnWith<ComponentProps<Page>>(async () => ({ default: (await import('./PlacePage')).PlacePage }));
