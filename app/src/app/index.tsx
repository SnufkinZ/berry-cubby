import { Redirect } from 'expo-router';

import { HOME_ROOM } from '../shell/config';

/** Cold start opens Today (docs/ui/design_navigation.md §5.1). */
export default function Launch() {
  return <Redirect href={{ pathname: '/room/[roomId]', params: { roomId: HOME_ROOM } }} />;
}
