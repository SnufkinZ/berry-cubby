/** The player store's order of events (design_music §4.6, §5.2, §5.3), on a stand-in audio context. */
import { playScore } from '../player';
import { loadMusicSwitch, musicState, playMusic, stopMusic } from '../music';

const mockAudio = { state: 'suspended' as string, resume: jest.fn(() => new Promise<void>(() => {})), decodeAudioData: jest.fn(async () => ({})) };
jest.mock('react-native-audio-api', () => ({ AudioContext: jest.fn(() => mockAudio), AudioManager: { setSystemOptions: jest.fn() } }));
jest.mock('expo-asset', () => ({ Asset: { fromModule: () => ({ localUri: 'file://x', uri: 'file://x', downloadAsync: async () => undefined }) } }));
const mockPlaying = { position: () => 0, stop: jest.fn() };
jest.mock('../player', () => ({ ...jest.requireActual('../player'), playScore: jest.fn(() => mockPlaying) }));
let mockSaved: string | null = null;
let mockReadSwitch: () => void = () => {};
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(() => new Promise((resolve) => { mockReadSwitch = () => resolve(mockSaved); })),
  setItem: jest.fn(async () => undefined),
}));

const tune = 'L:1/4\nV:1 name=piano\nC D E F |';
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  stopMusic();
  jest.mocked(playScore).mockClear();
});

it('waits for a touch when the browser holds audio, even if resume never settles', async () => {
  mockAudio.state = 'suspended';
  void playMusic('song', 'u.s.1', tune);
  for (let i = 0; i < 5; i++) await settle();
  expect(musicState().status).toBe('waiting');
  expect(playScore).not.toHaveBeenCalled();
});

it('does not sound a play made before the switch was read as off', async () => {
  mockAudio.state = 'running';
  mockSaved = '0';
  const switchRead = loadMusicSwitch();
  const played = playMusic('song', 'u.s.1', tune);
  mockReadSwitch();
  await switchRead;
  await played;
  expect(musicState().status).toBe('idle');
  expect(playScore).not.toHaveBeenCalled();
});
