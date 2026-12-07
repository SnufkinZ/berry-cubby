/** The demo's recordings, one per language (design_agent §4.10); a language without one plays English. */
import type { DemoRecording } from '../recording';
import type { DemoLanguage } from '../script';
import en from './en.json';

export const RECORDINGS: Partial<Record<DemoLanguage, DemoRecording>> = { en: en as DemoRecording };
