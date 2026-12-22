import { requireNativeView } from 'expo';
import type { ViewProps } from 'react-native';
import type { KeyboardImagesProps } from './KeyboardImages';

const Area = requireNativeView<ViewProps & { onImage: (e: { nativeEvent: { uri: string } }) => void }>('KeyboardImages', 'KeyboardImagesArea');

/** Stickers and GIFs from the keyboard go to `onImage` (modules/keyboard-images). */
export function KeyboardImages({ onImage, style, children }: KeyboardImagesProps) {
  return <Area style={style} onImage={(e) => onImage(e.nativeEvent.uri)}>{children}</Area>;
}
