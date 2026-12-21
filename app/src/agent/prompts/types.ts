export interface Pacing {
  /** Typing speed for the "being typed" indicator (navigation §4.7). */
  charsPerSecond: number;
  /** Pause between bubbles. */
  pauseMs: number;
  /** Bounds on one bubble's typing time; 600 and 6000 ms when absent. */
  minMs?: number;
  maxMs?: number;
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

/** What may be reworded in debug mode: `card` is one character's, the other two are everyone's. */
export type PromptPart = 'card' | 'shared' | 'base';

/** What one turn is given. */
export interface PromptTexts {
  constitution: string;
  shared: string;
  card: string;
  /** Hash of each edited part; absent when all is as shipped. */
  edited?: Partial<Record<PromptPart, string>>;
}
