import type { Box } from './pageLayout';

/** One text of a picture, in the picture's pixels. */
export interface PlacedText {
  text: string;
  box: Box;
  clip: Box;
  /** A photo is drawn as a grey box. */
  photo: boolean;
  /** Cells that later art covers. */
  covered: Box[];
  colour: string;
  outline?: string;
  /** Pixels per point. */
  scale: number;
  size: number;
  family?: string;
  weight: string;
  align: 'left' | 'center' | 'right';
  maxLines?: number;
}
export const PHOTO_GREY = '#9a9a9a';
export const JPEG_QUALITY = 90;
