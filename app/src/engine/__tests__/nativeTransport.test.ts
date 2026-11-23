import { requireNativeModule } from 'expo';
import { limits } from '../limits';
import { platform } from '../platform';

jest.mock('expo', () => ({ requireNativeModule: jest.fn() }));

it('invalidates every live native handle once and accepts a fresh runtime after native core loss', async () => {
  let next = 0;
  const bridge = {
    create: jest.fn(async () => ++next),
    run: jest.fn(async () => 'ok'),
    destroy: jest.fn(async () => {}),
  };
  (requireNativeModule as jest.Mock).mockReturnValue(bridge);
  const notify = jest.fn();
  const unsubscribe = platform.onLoss!(notify);
  const first = await platform.create(limits);
  const second = await platform.create(limits);
  try {
    bridge.run.mockRejectedValueOnce(new Error('Runtime expired'));
    await expect(platform.run(first, 'turn')).rejects.toThrow('Runtime expired');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(bridge.destroy.mock.calls).toEqual([[first], [second]]);

    bridge.run.mockRejectedValueOnce(new Error('Runtime expired'));
    await expect(platform.run(second, 'late turn')).rejects.toThrow('Runtime expired');
    expect(notify).toHaveBeenCalledTimes(1);
    const fresh = await platform.create(limits);
    try { await expect(platform.run(fresh, 'new turn')).resolves.toBe('ok'); }
    finally { platform.destroy(fresh); }
  } finally { unsubscribe(); platform.destroy(first); platform.destroy(second); }
});
