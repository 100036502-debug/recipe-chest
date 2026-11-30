// Simple fake @upstash/redis mock for testing

let kvImplementation = null;

export function getKv() {
  if (!kvImplementation) {
    const { createFakeKv } = await import('./helpers/fake-kv.js');
    kvImplementation = createFakeKv();
  }
  return kvImplementation;
}

// Direct API for use in other fake modules
let fakeKvInstance = getKv();
export const FakeKV = {
  get: fakeKvInstance.get,
  set: fakeKvInstance.set,
  del: fakeKvInstance.del,
  mget: fakeKvInstance.mget,
  incr: fakeKvInstance.incr,
  expire: fakeKvInstance.expire,
  ttl: fakeKvInstance.ttl,
  strlen: fakeKvInstance.strlen,
  ping: fakeKvInstance.ping,
  lrange: fakeKvInstance.lrange,
  lpush: fakeKvInstance.lpush,
  lrem: fakeKvInstance.lrem,
  sadd: fakeKvInstance.sadd,
  sismember: fakeKvInstance.sismember,
  srem: fakeKvInstance.srem,
  smembers: fakeKvInstance.smembers,
};

export { createFakeKv } from './helpers/fake-kv.js';
