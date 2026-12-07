import type { ReactNode } from 'react';

export type PageMotion = 'crossfade' | 'push' | 'pop';

export function PageStack({ children }: { children: ReactNode }) {
  return children;
}

export function transitionPage(navigate: () => void, _motion: PageMotion) {
  navigate();
}

export function finishPageTransition() {}
