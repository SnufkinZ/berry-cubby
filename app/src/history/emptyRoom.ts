/** Where a room she builds starts (patch_log §5.1): one page `main`, an empty script, blocks. */
import { storedScript } from '../template/storedScript';
import type { RoomDocument } from './types';

export const EMPTY_ROOM: RoomDocument = {
  blocks: true,
  pages: [{ name: 'main', tree: { id: 'page', type: 'page' } }],
  arts: {},
  script: storedScript({ bindings: [], body: '' }),
  title: '',
};
/** A room id: lowercase letters, digits and dashes. */
export const ROOM_ID = /^[a-z][a-z0-9-]{0,39}$/;
