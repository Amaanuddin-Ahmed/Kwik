const { getDefaultConfig } = require("expo/metro-config");
const config = getDefaultConfig(__dirname);
const packages = require('node:path').resolve(__dirname, '../../packages');
config.watchFolders = [...config.watchFolders, packages];
// Shared TypeScript also builds under NodeNext, which requires .js import suffixes.
config.resolver.resolveRequest = (context, name, platform) => {
  if (/^@kwik\/(design|domain|contracts)$/.test(name)) {
    return context.resolveRequest(context, packages + '/' + name.split('/')[1] + '/dist/index.js', platform);
  }
  if (name.startsWith('.') && name.endsWith('.js') && context.originModulePath.startsWith(__dirname) &&
      !context.originModulePath.includes('node_modules')) {
    return context.resolveRequest(context, name.slice(0,-3), platform);
  }
  return context.resolveRequest(context, name, platform);
};
module.exports = config;
