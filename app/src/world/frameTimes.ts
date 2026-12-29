/** How the system says a run ended: when, why, what the app took, and whether the user was in it. */
export interface Exit { at: number; reason: string; why: string; mb: number; front: boolean }
/** What it wrote about such an end: the threads as text, or the crash of native code as the bytes of a tombstone in base64. Holds more than anyone should hand on (trace.ts). */
export interface Trace { crash: boolean; data: string }
/** The system's record of the frames it showed (docs/ui/design_world_engine.md §7.1). Only Android keeps one we can read. */
export interface FrameTimes {
  /** Keeps the screen on until `stop`, also where it is false: there is no record. */
  start(): Promise<boolean>;
  /** Six numbers a frame: `FRAME_NUMBERS`. */
  stop(): Promise<number[]>;
  best(): Promise<number>;
  /** What the app takes of the phone's memory now, in MB; a build from before this was added has none. */
  memory?(): Promise<number>;
  /** How the app's earlier runs ended, the last first; from Android 11 on. */
  exits?(): Promise<Exit[]>;
  /** What there is about the one that ended at this time; null when that is nothing. */
  trace?(at: number): Promise<Trace | null>;
  /** The phone's memory, in MB: all of it, what is free, and what the system gives one app for its code. */
  phone?(): Promise<{ total: number; free: number; most: number; low: boolean }>;
}
export const frameTimes: FrameTimes | null = null;
