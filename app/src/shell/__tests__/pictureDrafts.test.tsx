import { act, renderHook } from '@testing-library/react-native';

import type { PictureData } from '../../agent/pictures/pictures';
import { usePictureDrafts } from '../pictures';

const mockReady: ((d: PictureData) => void)[] = [];
const mockLetGo = jest.fn();
jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('../../agent/appMind', () => ({}));
jest.mock('../ShellProvider', () => ({}));
jest.mock('../pictureBytes', () => ({ letGo: (uri: string) => mockLetGo(uri), sweepCopies: () => undefined }));
jest.mock('../sendPicture', () => ({ preparePicture: () => new Promise((done) => mockReady.push(done)) }));

it('never holds more than four, when one is taken away while others are made ready', async () => {
  const { result } = await renderHook(() => usePictureDrafts());
  const ready = (n: number) => act(async () => mockReady.shift()!({ w: 1, h: 1, url: `${n}` }));
  await act(async () => void result.current.add(['1', '2', '3']));
  await ready(1);
  await act(async () => result.current.remove(result.current.drafts[0]));
  await act(async () => void result.current.add(['4', '5', '6', '7']));
  expect(result.current.trouble).toBe('limit');
  // Two were still on their way, so two more fit; the rest are let go.
  expect(mockLetGo.mock.calls).toEqual([['6'], ['7']]);
  while (mockReady.length) await ready(mockReady.length);
  expect(result.current.drafts).toHaveLength(4);
  expect(result.current.busy).toBe(false);
});
