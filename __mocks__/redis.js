// Mock @upstash/redis for testing purposes
let fakeKV = require('./fake-redis').getKv();
export function getKv() { return fakeKV; }

export { Redis } from './fake-redis.js';
export const FakeKV; // for backward compatibility