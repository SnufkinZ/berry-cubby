/** The app's one engine host: rooms on screen and her trial renders share it (design_isolated_engine §4.3). */
import { createEngine } from '../engine/host/layer';
import { platform } from '../engine/platform';
import { deviceStore } from '../data/sqlite';
import { ROOM_PACKAGES } from './config';
import { roomSource } from './roomHistory';

export const logic = createEngine(platform, ROOM_PACKAGES, undefined, deviceStore, roomSource);
