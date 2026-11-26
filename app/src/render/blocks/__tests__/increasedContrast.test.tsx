import { act, render } from '@testing-library/react-native';
import { AccessibilityInfo, Platform, StyleSheet } from 'react-native';
import { contrast } from '../../../blocks/colour';
import { WARM_CABIN } from '../../../blocks/packs/warmCabin';
import { WARM_CABIN_SHADER } from '../../../blocks/packs/warmCabinShader';
import { makeSceneBuilder, playback } from '../../../blocks/playback';
import { skyAt } from '../../../blocks/shaderBuffers';
import { art1, tile } from '../../../blocks/build';
import { TextOverlay, useTextBoxes } from '../TextOverlay';
import type { SharedValue } from 'react-native-reanimated';

jest.mock('react-native-reanimated', () => ({}));
jest.mock('../CanvasTiles', () => ({}));
jest.mock('../persistentLooks', () => ({ sampleLook: function* () { return { outline: '#111111' }; } }));

const pack = WARM_CABIN;
const pieces = [{ id: 'sticker', hash: 'sticker', x: 1, y: 0, art: art1(tile(1, 1, 'planks:birch')) }];
const texts = [{ node: 'note', text: 'Note', x: 0, y: 0, w: 3, h: 1, colour: 'ink' }];
const builder = makeSceneBuilder(pack);
const pb = playback(pieces, pack, 3, 1, true, builder);
function Fixture() {
  const boxes = useTextBoxes(pieces, texts, pack);
  return <TextOverlay texts={texts} pieces={pieces} boxes={boxes} builder={builder} pb={pb} moving={new Set()}
    tiles={[]} tick={{ value: 0 } as SharedValue<number>} pack={pack} shaderPack={WARM_CABIN_SHADER}
    w={3} h={1} B={3} scenes={[]} sky={skyAt(WARM_CABIN_SHADER, 12)} lighting lightingFrames={[]}
    changingLight={false} sampled={{}} revealed={new Set()} />;
}

afterEach(() => jest.restoreAllMocks());

it('reveals live and preserves the sticker', async () => {
  const os = Platform.OS;
  let changed!: (enabled: boolean) => void;
  let initial!: (enabled: boolean) => void;
  const remove = jest.fn();
  const method = os === 'ios' ? 'isDarkerSystemColorsEnabled' : 'isHighTextContrastEnabled';
  jest.spyOn(AccessibilityInfo, method).mockReturnValue(new Promise(resolve => { initial = resolve; }));
  const event = jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((_name, listener) => {
    changed = listener as typeof changed;
    return { remove };
  });
  const screen = await render(<Fixture />);
  expect(event.mock.calls[0][0]).toBe(os === 'ios' ? 'darkerSystemColorsChanged' : 'highTextContrastChanged');
  const glyphStyles = () => screen.getAllByText('Note', { includeHiddenElements: true })
    .map(node => StyleSheet.flatten(node.props.style));
  const glowing = () => glyphStyles().find(s => s.textShadowRadius === 8);
  expect(glowing()).toBeUndefined();
  await act(() => changed(true));
  await act(() => initial(false));
  expect(contrast(glowing().color, pack.reveal.plate)).toBeGreaterThanOrEqual(4.5);
  const text = screen.getAllByText('Note', { includeHiddenElements: true });
  const left = new Set<number>();
  for (const glyph of text) {
    for (let parent = glyph.parent; parent; parent = parent.parent) {
      const s = StyleSheet.flatten(parent.props.style);
      if (s?.overflow === 'hidden' && s.width === 3 && s.height === 3) left.add(s.left);
    }
  }
  expect([...left].sort()).toEqual([0, 6]);
  await act(() => changed(false));
  expect(glowing()).toBeUndefined();
  await screen.unmount();
  expect(remove).toHaveBeenCalled();
});
