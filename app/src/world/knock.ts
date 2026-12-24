/**
 * The wooden fish's knock (docs/ui/design_world_engine.md §4.5): it sounds at
 * contact, from the thread that has the finger, so a busy JS thread does not
 * hold it back. The sound is computed here; there is no file.
 */
import { Platform } from 'react-native';
import type { AudioContext } from 'react-native-audio-api';
import { scheduleOnRN } from 'react-native-worklets';

const LENGTH_S = 0.24;
/** The hollow body's modes: ratio to the lowest, loudness, how fast each dies away. */
const MODES = [[1, 1, 26], [1.58, 0.42, 38], [2.74, 0.2, 60]] as const;
const LOWEST_HZ = 610;

export function knockWave(rate: number): Float32Array {
  const wave = new Float32Array(Math.ceil(LENGTH_S * rate));
  let peak = 0, noise = 1;
  for (let i = 0; i < wave.length; i++) {
    const t = i / rate;
    let v = 0;
    // Struck wood starts a little sharp.
    for (const [ratio, gain, decay] of MODES) v += gain * Math.exp(-decay * t) * Math.sin(2 * Math.PI * LOWEST_HZ * ratio * (t + 0.0011 * (1 - Math.exp(-90 * t))));
    noise = (noise * 16807) % 2147483647;
    v += 0.5 * Math.exp(-900 * t) * (noise / 1073741823.5 - 1);
    // In within 1 ms and out at the end, so neither clicks.
    wave[i] = v * Math.min(1, t / 0.001) * Math.min(1, (LENGTH_S - t) / 0.02);
    peak = Math.max(peak, Math.abs(wave[i]));
  }
  return wave.map((v) => (0.8 * v) / peak);
}

/** The parts of the audio library's native objects used below. */
interface NativeSource { setBuffer(b: object): void; connect(to: object): void; start(when: number, offset: number, duration?: number): void }
interface NativeContext { destination: object; currentTime: number; createBufferSource(options: object): NativeSource }
export interface Knock {
  /**
   * Native objects, for the UI thread. This context is the knock's own: the library lets one
   * thread at a time change what a context plays, and after `makeKnock` that is the UI thread.
   */
  native: { context: NativeContext; buffer: object } | null;
  /** The same from the JS thread, for the web and when the UI thread cannot. */
  play(): void;
  close(): void;
}

export async function makeKnock(): Promise<Knock | null> {
  try {
    // Loaded here, as the music does: the native module loads only when something sounds.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const api = require('react-native-audio-api') as typeof import('react-native-audio-api');
    const context: AudioContext = new api.AudioContext();
    const wave = knockWave(context.sampleRate);
    const buffer = context.createBuffer(1, wave.length, context.sampleRate);
    buffer.copyToChannel(wave as Float32Array<ArrayBuffer>, 0);
    // A browser holds audio until a touch and leaves this pending; the first knock asks again.
    const running = context.resume();
    if (Platform.OS !== 'web') await running;
    else running.catch(() => undefined);
    const inner = context as unknown as { context: NativeContext };
    return {
      native: Platform.OS === 'web' ? null : { context: inner.context, buffer: (buffer as unknown as { buffer: object }).buffer },
      play() {
        if (Platform.OS === 'web') context.resume().catch(() => undefined);
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        source.start();
      },
      close: () => void Promise.resolve(context.close()).catch(() => undefined),
    };
  } catch {
    return null;
  }
}

/** Who started the sound: the UI thread by itself, the JS thread when it gets to it, or nobody. */
export type Struck = 'direct' | 'later' | 'silent';

/** Sounds it now. It says that the sound was handed to the system, not when it is heard. */
export function strike(knock: Pick<Knock, 'native' | 'play'> | null): Struck {
  'worklet';
  if (!knock) return 'silent';
  if (knock.native) {
    try {
      const source = knock.native.context.createBufferSource({});
      source.setBuffer(knock.native.buffer);
      source.connect(knock.native.context.destination);
      source.start(0, 0, undefined);
      return 'direct';
    } catch {
      // The JS thread does it below.
    }
  }
  scheduleOnRN(knock.play);
  return 'later';
}
