import { useEffect, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { useI18nState } from './hooks';
import { initI18n, refreshFromDevice } from './store';

/** Starts i18n, renders children once a language is ready, and follows device changes on foreground. */
export function I18nProvider({ children, fallback = null }: { children: ReactNode; fallback?: ReactNode }) {
  const { ready } = useI18nState();
  useEffect(() => {
    void initI18n();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refreshFromDevice();
    });
    return () => sub.remove();
  }, []);
  return ready ? <>{children}</> : <>{fallback}</>;
}
