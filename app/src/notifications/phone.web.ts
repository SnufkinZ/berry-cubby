/** Browsers have no local notifications of ours (design_notifications §2). */
import type { Phone } from './notifications';

export const phone: Phone = {
  permission: async () => 'unsupported',
  ask: async () => 'denied',
  scheduled: async () => [],
  schedule: async () => undefined,
  cancel: async () => undefined,
  presented: async () => [],
  dismiss: async () => undefined,
  onTap: () => () => undefined,
  activeSince: () => null,
};
