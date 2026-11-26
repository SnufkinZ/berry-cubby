/**
 * Loads the block canvas demo. Native platforms have Skia built in; the web
 * build loads CanvasKit first (BlocksDemoLoader.web.tsx).
 */
import BlocksDemo from './BlocksDemo';

export function BlocksDemoLoader() {
  return <BlocksDemo />;
}
