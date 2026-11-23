/** Candidates for device measurement (design 0.1.1 §5.5). */
export const limits = Object.freeze({
  memoryBytes: 8 * 1024 * 1024, stackBytes: 512 * 1024,
  messageMs: 50, loadMs: 250, effectsBytes: 512 * 1024, checkpointBytes: 1024 * 1024,
  watcherRounds: 20, navigation: 8, queue: 256, failures: 3, failureWindowMs: 60_000,
});
