import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

export function useIncreasedContrast() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'android' && Platform.OS !== 'ios') return;
    const android = Platform.OS === 'android';
    let awaitingInitial = true;
    const sub = AccessibilityInfo.addEventListener(
      android ? 'highTextContrastChanged' : 'darkerSystemColorsChanged',
      (value) => {
        awaitingInitial = false;
        setEnabled(value);
      },
    );
    const initial = android
      ? AccessibilityInfo.isHighTextContrastEnabled()
      : AccessibilityInfo.isDarkerSystemColorsEnabled();
    initial.then((value) => {
      if (awaitingInitial) setEnabled(value);
    }).catch(() => { /* Keep the default until the platform publishes a change. */ });
    return () => {
      awaitingInitial = false;
      sub.remove();
    };
  }, []);
  return enabled;
}
