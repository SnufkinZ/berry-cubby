import type { ReactNode } from 'react';
import { View, type ViewStyle } from 'react-native';

export interface KeyboardImagesProps {
  /** A picture came from the keyboard or the clipboard. */
  onImage: (uri: string) => void;
  style?: ViewStyle;
  children: ReactNode;
}

/** Where the system hands a text input no pictures, this only holds the input. */
export function KeyboardImages({ style, children }: KeyboardImagesProps) {
  return <View style={style}>{children}</View>;
}
