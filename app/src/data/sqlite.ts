import { openDatabaseSync } from 'expo-sqlite';
import { DataStore } from './store';

export const deviceStore = new DataStore(() => openDatabaseSync('rooms.db'));

