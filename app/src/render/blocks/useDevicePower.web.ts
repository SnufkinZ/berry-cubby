// Browsers expose charge state, but no operating-system power-saver signal.
export function useDevicePower() {
  return false;
}
