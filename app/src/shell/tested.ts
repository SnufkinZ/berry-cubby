/** What the speed test reaches of the app while it is mounted (docs/ui/design_world_engine.md §7.1). */
import type { TextInputInstance } from 'react-native';

import type { Home, Opening } from '../world/home';
import type { Stage } from '../world/stage';

export interface TestedHome {
  home: Home; stage: Stage;
  /** What is between the band and the bar, in points. */
  view: { top: number; bottom: number };
  saving: boolean;
  /** How it came up when the app was started. */
  start: () => Opening | null;
}
export const tested: {
  home: TestedHome | null;
  /** Opens her home anew: with the pictures the device kept, or from nothing. What is kept stays. */
  reopen: ((kept: boolean) => void) | null;
  /** The field of Chat. */
  field: TextInputInstance | null;
} = { home: null, reopen: null, field: null };
