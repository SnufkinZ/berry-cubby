import { requireOptionalNativeModule } from 'expo';

import type { FrameTimes } from './frameTimes';

export const frameTimes = requireOptionalNativeModule<FrameTimes>('FrameTimes');
