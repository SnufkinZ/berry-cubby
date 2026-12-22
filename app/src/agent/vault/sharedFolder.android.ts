import { requireOptionalNativeModule } from 'expo';

import type { SharedFolder } from './sharedFolder';

export const sharedFolder = requireOptionalNativeModule<SharedFolder>('SharedFolder');
