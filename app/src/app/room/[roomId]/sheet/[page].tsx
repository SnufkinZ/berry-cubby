import { RoomScreen } from '../../../../shell/screens';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- strip the acceptance fixture from production bundles
export default __DEV__ ? require('../../../../dev/HistoryTypingSheet').HistoryTypingSheet : RoomScreen;
