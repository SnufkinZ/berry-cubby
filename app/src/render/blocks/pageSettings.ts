import { createContext } from 'react';
import { WARM_CABIN } from '../../blocks/packs/warmCabin';
import type { ShaderPack, StylePack } from '../../blocks/types';

export const PageSettings = createContext<{
  pack: StylePack;
  hour?: number;
  zoom: number;
  shader?: boolean;
  shaderPack?: ShaderPack;
}>({
  pack: WARM_CABIN,
  zoom: 1,
});
