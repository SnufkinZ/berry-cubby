/**
 * On the web, the browser's Back closes the floating dialog before anything
 * else (docs/ui/design_navigation.md §5.2, §5.7). While the dialog is open the
 * current history entry is duplicated; Back returns to the page's own entry
 * (the router sees the same entry and stays) and the dialog closes. Closing
 * the dialog any other way removes the duplicate first. Elsewhere this does
 * nothing: Android's back button is handled by the shell directly.
 */
import { Platform } from 'react-native';

export interface DialogHistory {
  /** Listens for the browser's Back; returns the cleanup. */
  attach(): () => void;
  /** The dialog opened. */
  opened(): void;
  /** The dialog closed without Back; `then` runs once the extra entry is gone. */
  closed(then?: () => void): void;
}

export function createDialogHistory(onBack: () => void): DialogHistory {
  const web = Platform.OS === 'web' && typeof window !== 'undefined' && !!window.history;
  let active = false;
  const onPop = () => {
    if (!active) return;
    active = false;
    onBack();
  };
  return {
    attach() {
      if (!web) return () => {};
      window.addEventListener('popstate', onPop);
      return () => window.removeEventListener('popstate', onPop);
    },
    opened() {
      if (!web || active) return;
      window.history.pushState(window.history.state, '', window.location.href);
      active = true;
    },
    closed(then) {
      if (!web || !active) {
        then?.();
        return;
      }
      active = false;
      if (then) window.addEventListener('popstate', () => then(), { once: true });
      window.history.back();
    },
  };
}
