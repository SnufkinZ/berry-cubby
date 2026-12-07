import type { ReactNode } from 'react';

import { motion } from '../design/tokens';
import { useDirection } from '../i18n';
import type { PageMotion } from './pageTransition';

const STACK_ID = 'berry-page-stack';
const READY = '[data-testid="active-page-ready"], [data-testid="active-room-page"] :is([data-testid="room-page-ready"], [data-testid="block-page"] canvas)';
const READY_TIMEOUT_MS = 400;

type TransitionScope = HTMLElement & {
  startViewTransition?: (update: () => Promise<void>) => ViewTransition;
};

export function PageStack({ children }: { children: ReactNode }) {
  const direction = useDirection();
  return (
    <div id={STACK_ID} dir={direction} style={{ display: 'flex', flex: 1, flexDirection: 'column', position: 'relative' }}>
      <style>{`
        #${STACK_ID}::view-transition { pointer-events: none; }
        #${STACK_ID}::view-transition-group(root),
        #${STACK_ID}::view-transition-old(root),
        #${STACK_ID}::view-transition-new(root) {
          animation-duration: ${motion.quick}ms;
          animation-timing-function: cubic-bezier(${motion.easeOut.join(',')});
        }
        #${STACK_ID}[data-page-motion="push"] { --berry-page-shift: 8%; }
        #${STACK_ID}[data-page-motion="pop"] { --berry-page-shift: -8%; }
        #${STACK_ID}[data-page-motion="push"]:dir(rtl) { --berry-page-shift: -8%; }
        #${STACK_ID}[data-page-motion="pop"]:dir(rtl) { --berry-page-shift: 8%; }
        #${STACK_ID}:is([data-page-motion="push"], [data-page-motion="pop"])::view-transition-group(root),
        #${STACK_ID}:is([data-page-motion="push"], [data-page-motion="pop"])::view-transition-old(root),
        #${STACK_ID}:is([data-page-motion="push"], [data-page-motion="pop"])::view-transition-new(root) {
          animation-duration: ${motion.base}ms;
        }
        #${STACK_ID}:is([data-page-motion="push"], [data-page-motion="pop"])::view-transition-old(root) {
          animation-name: berry-page-out;
        }
        #${STACK_ID}:is([data-page-motion="push"], [data-page-motion="pop"])::view-transition-new(root) {
          animation-name: berry-page-in;
        }
        @keyframes berry-page-in { from { opacity: 0; transform: translateX(var(--berry-page-shift)); } }
        @keyframes berry-page-out { to { opacity: 0; transform: translateX(calc(-1 * var(--berry-page-shift))); } }
      `}</style>
      {children}
    </div>
  );
}

let cancelTransition: (() => void) | undefined;

export function finishPageTransition() {
  cancelTransition?.();
}

export function transitionPage(changeRoute: () => void, pageMotion: PageMotion) {
  finishPageTransition();
  const scope = typeof document === 'undefined' ? null : document.getElementById(STACK_ID) as TransitionScope | null;
  const previous = scope?.querySelector(READY);
  if (!scope?.startViewTransition || !previous || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    changeRoute();
    return;
  }

  let canceled = false;
  let stopWaiting: (() => void) | undefined;
  let dispatched = false;
  const navigate = () => {
    if (dispatched) return;
    dispatched = true;
    changeRoute();
  };
  scope.dataset.pageMotion = pageMotion;
  const transition = scope.startViewTransition(async () => {
    if (canceled) return;
    navigate();
    const ready = await new Promise<boolean>(resolve => {
      let frame = 0;
      const finish = (visible: boolean) => {
        cancelAnimationFrame(frame);
        clearTimeout(timeout);
        stopWaiting = undefined;
        resolve(visible);
      };
      const timeout = setTimeout(() => finish(false), READY_TIMEOUT_MS);
      stopWaiting = () => finish(false);
      const check = () => {
        const next = scope.querySelector(READY);
        const hasCanvasSurface = !(next instanceof HTMLCanvasElement) || (next.width > 0 && next.height > 0);
        // Let the newly mounted canvas draw before the browser captures it.
        frame = next && next !== previous && hasCanvasSurface
          ? requestAnimationFrame(() => finish(true))
          : requestAnimationFrame(check);
      };
      frame = requestAnimationFrame(check);
    });
    if (!ready) transition.skipTransition();
  });
  const cancel = () => {
    canceled = true;
    navigate();
    stopWaiting?.();
    transition.skipTransition();
  };
  cancelTransition = cancel;
  // Skipping a visual transition is normal, including for consecutive taps.
  void transition.ready.catch(() => {});
  const done = () => {
    if (cancelTransition !== cancel) return;
    cancelTransition = undefined;
    delete scope.dataset.pageMotion;
  };
  void transition.finished.then(done, done);
}
