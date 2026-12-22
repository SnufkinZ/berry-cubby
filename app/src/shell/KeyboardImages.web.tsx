import { useEffect, useRef, type ComponentRef } from 'react';
import { View } from 'react-native';
import type { KeyboardImagesProps } from './KeyboardImages';

/** Pictures pasted into the input go to `onImage`. */
export function KeyboardImages({ onImage, style, children }: KeyboardImagesProps) {
  const area = useRef<ComponentRef<typeof View>>(null);
  const take = useRef(onImage);
  useEffect(() => { take.current = onImage; });
  useEffect(() => {
    const el = area.current as unknown as HTMLElement | null;
    const paste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
      if (!files.length) return;
      e.preventDefault();
      files.forEach((f) => take.current(URL.createObjectURL(f)));
    };
    el?.addEventListener('paste', paste);
    return () => el?.removeEventListener('paste', paste);
  }, []);
  return <View ref={area} style={style}>{children}</View>;
}
