/** Where she may write room code (ADR-0001, ADR-0008): web on; Android waits for the phone measurements, iOS for Apple. */
import { Platform } from 'react-native';

export const SCRIPTS_ON = Platform.OS === 'web';
