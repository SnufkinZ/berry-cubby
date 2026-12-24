/** The system's record of the frames it showed (docs/ui/design_world_engine.md §7.1). Only Android keeps one we can read. */
export interface FrameTimes {
  /** Keeps the screen on until `stop`, also where it is false: there is no record. */
  start(): Promise<boolean>;
  /** Six numbers a frame: `FRAME_NUMBERS`. */
  stop(): Promise<number[]>;
  best(): Promise<number>;
}
export const frameTimes: FrameTimes | null = null;
