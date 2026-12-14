const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');

const config = getDefaultConfig(__dirname);
// Router enumerates route files before dead-code elimination. Exclude the development routes
// from release discovery, and keep their acceptance modules out of release dependency graphs.
if (process.env.NODE_ENV === 'production') {
  const existing = config.resolver.blockList ?? [];
  config.resolver.blockList = [].concat(existing, /[/\\]src[/\\]app[/\\](dev|block-canvas-spike)\.tsx$/);
}
const devDirectory = path.join(__dirname, 'src', 'dev') + path.sep;
const guardedTargets = new Map([
  [path.join(__dirname, 'src/app/dev.tsx'), path.join(devDirectory, 'Gallery')],
  [path.join(__dirname, 'src/app/room/[roomId]/sheet/[page].tsx'), path.join(devDirectory, 'HistoryTypingSheet')],
]);
const resolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  if (!context.dev && name.startsWith('.') &&
      path.resolve(path.dirname(context.originModulePath), name) === guardedTargets.get(context.originModulePath)) {
    return { type: 'empty' };
  }
  return (resolveRequest ?? context.resolveRequest)(context, name, platform);
};
const serializerHook = config.serializer.experimentalSerializerHook;
config.serializer.experimentalSerializerHook = (graph, delta) => {
  if (!graph.transformOptions.dev) {
    for (const file of graph.dependencies.keys()) {
      if (file.startsWith(devDirectory)) {
        throw new Error('Development module in production dependency graph: ' + path.relative(__dirname, file));
      }
    }
  }
  return serializerHook(graph, delta);
};
if (!config.resolver.assetExts.includes('wasm')) config.resolver.assetExts.push('wasm');
// The engine needs SharedArrayBuffer, so every page must be cross-origin isolated. Expo serves
// some pages (the root `/`) from middleware ahead of Metro's, so the headers go on when any
// response writes its head rather than in a middleware of our own.
const http = require('node:http');
const writeHead = http.ServerResponse.prototype.writeHead;
if (!writeHead.isolated) {
  http.ServerResponse.prototype.writeHead = function (...args) {
    if (!this.headersSent) {
      if (!this.hasHeader('Cross-Origin-Opener-Policy')) this.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
      if (!this.hasHeader('Cross-Origin-Embedder-Policy')) this.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    }
    return writeHead.apply(this, args);
  };
  http.ServerResponse.prototype.writeHead.isolated = true;
}
module.exports = config;

