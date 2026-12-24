/** Power saving, known before the first place is prepared (docs/ui/design_world_engine.md §5.7). */
import { addLowPowerModeListener, isLowPowerModeEnabledAsync } from 'expo-battery';
import { useEffect, useState } from 'react';

/** Undefined until the system has answered. */
export function usePowerSaving(): boolean | undefined {
  const [saving, setSaving] = useState<boolean>();
  useEffect(() => {
    let alive = true;
    isLowPowerModeEnabledAsync().catch(() => false).then((on) => alive && setSaving(on));
    const listening = addLowPowerModeListener(({ lowPowerMode }) => setSaving(lowPowerMode));
    return () => {
      alive = false;
      listening.remove();
    };
  }, []);
  return saving;
}
