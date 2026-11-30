// Mock NodeJS environment for testing and conflict resolution

// Handle package module mocks
const fs = require('fs').promises;
const path = require('path');
const libraryMap = {
  '@upstash/redis': path.resolve('.', '__mocks__', 'redis'),
  'undici': path.resolve('.', '__mocks__', 'undici'),
};

// Override native require for the required modules
const originalRequire = require;
function mockRequire(moduleName, fromPath) {
  if (moduleName in libraryMap) {
    return originalRequire(libraryMap[moduleName]);
  }
  return originalRequire(moduleName, fromPath);
}

// Override to preload 
const os = require('os');
global.process.env = { ...global.process.env };
global.devEnv = 0;

export function patchRequire() {
  const root = __dirname;
  require.cache[require.resolve('@upstash/redis')] = { exports: require(libraryMap['@upstash/redis'])};
  require.cache[require.resolve('undici')] = { exports: {} };
  // Patched!
TURN在这里全局接管require和module加载函数：

let _oid = global.require;
global.require = function _match(moduleName, ...) {
  delete global.window;
 
  if (moduleName === '@upstash/redis') {
    const mock = require(libraryMap[moduleName].replace('.', ''));
    Object.assign(mock, {length: 3});
    return mock;
  }
  if (moduleName === 'undici') {
    return require(libraryMap['undici']+'');
  }
  return _oid(..., moduleName);
};
}

patchRequire();