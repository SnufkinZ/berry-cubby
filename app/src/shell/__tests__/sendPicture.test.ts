import { cleanGif, cleanWebp } from '../movingPicture';
import { letGo, pictureBytes } from '../pictureBytes';
import { kindOf, preparePicture } from '../sendPicture';

jest.mock('../../agent/appMind', () => ({}));
jest.mock('../pictureBytes', () => ({ pictureBytes: jest.fn(), letGo: jest.fn() }));
const mockSaved: object[] = [];
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg', WEBP: 'webp' },
  ImageManipulator: { manipulate: () => ({ renderAsync: async () => ({ width: 100, height: 80, saveAsync: async (o: object) => (mockSaved.push(o), { uri: 'made', width: 100, height: 80, base64: 'UklGRg' }) }) }) },
}));

const bytes = (text: string, more: number[] = []) => Uint8Array.from([...Array.from(text, (c) => c.charCodeAt(0)), ...more]);
const webp = (flags: number) => bytes('RIFF0000WEBPVP8X0000', [flags]);

it('knows a picture by its first bytes', () => {
  expect(kindOf(Uint8Array.of(0xff, 0xd8, 0xff))).toBe('jpeg');
  expect(kindOf(bytes('GIF89a'))).toBe('gif');
  expect(kindOf(webp(2))).toBe('webp-moving');
  expect(kindOf(webp(16))).toBe('webp');
  expect(kindOf(bytes('\x89PNG'))).toBe('other');
  expect(kindOf(new Uint8Array(0))).toBe('other');
});

const sub = (data: string) => [data.length, ...bytes(data), 0];
/** One pixel, with a loop, a delay, a comment and camera data; ending in stray bytes. */
const gif = (more: boolean) => Uint8Array.from([
  ...bytes('GIF89a'), 1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255,
  0x21, 0xff, ...sub('NETSCAPE2.0').slice(0, -1), 3, 1, 0, 0, 0,
  ...(more ? [0x21, 0xfe, ...sub('Home, 5 Hill St'), 0x21, 0xff, ...sub('XMP DataXMP').slice(0, -1), ...sub('gps')] : []),
  0x21, 0xf9, 4, 0, 10, 0, 0, 0,
  0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0,
  0x3b, ...(more ? bytes('tail') : []),
]);
const riff = (...parts: [string, number[]][]) => {
  const body = parts.flatMap(([name, data]) => [...bytes(name), data.length, 0, 0, 0, ...data, ...(data.length % 2 ? [0] : [])]);
  return Uint8Array.from([...bytes('RIFF'), body.length + 4, 0, 0, 0, ...bytes('WEBP'), ...body]);
};

it('takes everything but the picture out of a moving one', () => {
  expect(cleanGif(gif(true))).toEqual(gif(false));
  expect(cleanGif(gif(true).subarray(0, 40))).toBeNull();
  const frame: [string, number[]] = ['ANMF', [1, 2, 3]];
  const head = (flags: number): [string, number[]] => ['VP8X', [flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]];
  expect(cleanWebp(riff(head(0x1e), ['ANIM', [0, 0]], frame, ['EXIF', [7, 7, 7]], ['XMP ', [8]]))).toEqual(riff(head(0x12), ['ANIM', [0, 0]], frame));
  expect(cleanWebp(riff(head(2), frame).subarray(0, 40))).toBeNull();
});

it('keeps a moving picture for the user and a still for her; one too large is held still', async () => {
  (pictureBytes as jest.Mock).mockResolvedValueOnce(gif(true));
  expect(await preparePicture('x')).toEqual({ w: 100, h: 80, url: `data:image/gif;base64,${Buffer.from(gif(false)).toString('base64')}`, still: 'data:image/webp;base64,UklGRg' });
  expect(mockSaved.at(-1)).toMatchObject({ format: 'webp' });
  const large = new Uint8Array(4 * 1024 * 1024);
  large.set(bytes('GIF89a'));
  (pictureBytes as jest.Mock).mockResolvedValueOnce(large);
  expect(await preparePicture('x')).toEqual({ w: 100, h: 80, url: 'data:image/webp;base64,UklGRg' });
});

it('leaves no copy behind, whether the picture could be used or not', async () => {
  (letGo as jest.Mock).mockClear();
  (pictureBytes as jest.Mock).mockResolvedValueOnce(gif(true));
  await preparePicture('x');
  expect((letGo as jest.Mock).mock.calls).toEqual([['made'], ['x']]);
  (pictureBytes as jest.Mock).mockRejectedValueOnce(new Error('gone'));
  await expect(preparePicture('y')).rejects.toThrow('gone');
  expect(letGo).toHaveBeenLastCalledWith('y');
});
