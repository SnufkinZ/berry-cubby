import { useEffect, useState } from 'react';
import { Image, Text, View, type LayoutChangeEvent } from 'react-native';
import type { Label } from './pageText';

function PhotoSize({
  uri,
  width,
  onLayout,
}: {
  uri: string;
  width: number;
  onLayout: (e: LayoutChangeEvent) => void;
}) {
  const [ratio, setRatio] = useState<number>();
  useEffect(() => {
    let mounted = true;
    Image.getSize(
      uri,
      (w, h) => {
        if (mounted) setRatio(w > 0 ? h / w : 1);
      },
      () => {
        if (mounted) setRatio(1);
      },
    );
    return () => {
      mounted = false;
    };
  }, [uri]);
  return ratio === undefined ? null : (
    <View
      aria-hidden
      pointerEvents="none"
      style={{ position: 'absolute', width, height: width * ratio, opacity: 0 }}
      onLayout={onLayout}
    />
  );
}

export function MeasureLabel({
  label,
  maxWidth,
  fontScale,
  onLayout,
}: {
  label: Label;
  maxWidth: number;
  /** A text scale other than the system's, for the checker's narrow variant (design_her_view §4.1). */
  fontScale?: number;
  onLayout: (e: LayoutChangeEvent) => void;
}) {
  if (label.photo) return <PhotoSize uri={label.photo.uri} width={maxWidth} onLayout={onLayout} />;
  // A box of the widest width around it: an absolute text on its own is measured as wide as what
  // it lies in and only then made narrower, which leaves it the height of too few lines.
  return (
    <View pointerEvents="none" style={{ position: 'absolute', opacity: 0, width: maxWidth, alignItems: 'flex-start' }}>
      <Text
        testID="measure-label"
        aria-hidden
        importantForAccessibility="no-hide-descendants"
        numberOfLines={label.maxLines}
        allowFontScaling={fontScale === undefined}
        android_hyphenationFrequency="normal"
        style={{
          maxWidth,
          fontSize: label.size === undefined || fontScale === undefined ? label.size : label.size * fontScale,
          fontFamily: label.family,
          fontWeight: label.weight,
        }}
        onLayout={onLayout}
      >
        {label.text || ' '}
      </Text>
    </View>
  );
}
