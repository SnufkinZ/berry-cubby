import { createContext } from 'react';
import { WARM_CABIN } from '../../blocks/packs/warmCabin';
import type { StylePack } from '../../blocks/types';

export const PageSettings = createContext<{ pack: StylePack; hour?: number; zoom: number }>({
  pack: WARM_CABIN,
  zoom: 1,
});
