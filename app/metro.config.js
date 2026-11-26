const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');

const config = getDefaultConfig(__dirname);
// Router enumerates route files before dead-code elimination. Exclude the development route
// from release discovery, and keep its acceptance modules out of release dependency graphs.
if (process.env.NODE_ENV === 'production') {
  const existing = config.resolver.blockList ?? [];
  config.resolver.blockList = [].concat(existing, /[/\\]src[/\\]app[/\\]dev\.tsx$/);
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
const enhance = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const next = enhance ? enhance(middleware, server) : middleware;
  return (req, res, done) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    return next(req, res, done);
  };
};
module.exports = config;

