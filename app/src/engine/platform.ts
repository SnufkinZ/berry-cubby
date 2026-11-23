import { requireNativeModule } from 'expo';
import { limits } from './limits';
import type { EngineCore } from './types';

interface NativeCore {
  create(heap: number, stack: number): Promise<number>;
  run(id: number, turn: string, budgets: number[]): Promise<string>;
  destroy(id: number): Promise<void>;
}
const native = () => requireNativeModule<NativeCore>('QuickJSEngine');
const handles = new Set<number>();
const listeners = new Set<() => void>();
export const platform: EngineCore = {
  async create(l) {
    const id = await native().create(l.memoryBytes, l.stackBytes);
    handles.add(id);
    return id;
  },
  async run(id, turn) {
    try { return await native().run(id, turn, [limits.loadMs, limits.messageMs, limits.effectsBytes, limits.checkpointBytes]); }
    catch (error) {
      if (handles.has(id) && error instanceof Error && error.message.includes('Runtime expired')) {
        for (const live of [...handles]) platform.destroy(live);
        listeners.forEach(fn => fn());
      }
      throw error;
    }
  },
  destroy: id => { if (handles.delete(id)) void native().destroy(id).catch(() => {}); },
  onLoss: fn => { listeners.add(fn); return () => { listeners.delete(fn); }; },
};
