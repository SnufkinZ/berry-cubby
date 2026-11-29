export interface Pacing {
  /** Typing speed for the "being typed" indicator (navigation §4.7). */
  charsPerSecond: number;
  /** Pause between bubbles. */
  pauseMs: number;
}

/** A shipped character (design_agent §5.7). */
export interface Character {
  id: 'juni' | 'rowan' | 'bree' | 'tay';
  version: string;
  name: { en: string; 'zh-Hans': string };
  sex: 'female' | 'male';
  temperament: 'calm' | 'lively';
  /** `zh` covers CJK UI languages; `en` everything else. */
  pacing: { en: Pacing; zh: Pacing };
  /** The persona card, second person, English. */
  card: string;
}
