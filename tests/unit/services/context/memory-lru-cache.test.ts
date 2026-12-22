// tests/unit/services/context/memory-lru-cache.test.ts
//
// Behaviour coverage for the byte-budgeted LRU cache: recency refresh on get,
// existing-key replacement, byte accounting including multibyte text, and both
// eviction paths (normal LRU eviction and the oversized-insert full flush).
//
// Dimensions covered: behavior, render.
// Omitted:
//   integration — pure in-memory Map arithmetic; no fs, env, clock or network.
//   a11y        — no user-facing text, exit code or structured error message.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { MemoryLruCache } from '../../../../src/services/context/memory-lru-cache.js';

declareDimensions(
  'tests/unit/services/context/memory-lru-cache.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory Map arithmetic with no fs, env, clock or network boundary'
    },
    {
      dim: 'a11y',
      reason: 'no user-facing text, exit code or structured error message is produced'
    }
  ]
);

describe('behavior — byte accounting and insertion', () => {
  it('when entries are inserted, should count utf8 bytes and keep the starting size at zero', () => {
    // given: a fresh cache with a 20-byte budget
    // when: an empty cache is measured and an ASCII plus a multibyte entry are set
    // then: size tracks Buffer.byteLength (multibyte chars count as 4 bytes each)
    const cache = new MemoryLruCache(20);
    expect(cache.size()).toBe(0);

    cache.set('ascii', 'abcd');
    expect(cache.get('ascii')).toBe('abcd');
    expect(cache.size()).toBe(4);

    cache.set('emoji', '😀');
    expect(cache.get('emoji')).toBe('😀');
    expect(cache.size()).toBe(8);
  });

  it('when an existing key is overwritten, should replace its body and subtract the old bytes', () => {
    // given: a cache holding one key and a 10-byte budget
    // when: the same key is overwritten with a shorter body and then a longer one
    // then: size reflects only the current body while the value is updated
    const cache = new MemoryLruCache(10);
    cache.set('k', '123456');
    expect(cache.size()).toBe(6);

    cache.set('k', '12');
    expect(cache.get('k')).toBe('12');
    expect(cache.size()).toBe(2);

    cache.set('k', '12345678');
    expect(cache.get('k')).toBe('12345678');
    expect(cache.size()).toBe(8);
  });

  it('when inserted bytes exactly fit the budget, should not evict the entry', () => {
    // given: a cache trimmed to an exact 4-byte budget
    // when: a 4-byte value is inserted
    // then: the entry remains and size equals the budget
    const cache = new MemoryLruCache(4);

    cache.set('fit', 'abcd');

    expect(cache.get('fit')).toBe('abcd');
    expect(cache.size()).toBe(4);
  });

  it('when a zero-byte value is inserted into a zero-byte budget, should keep it', () => {
    // given: a cache with a budget of zero bytes
    // when: the empty string is inserted
    // then: it is not oversized and remains retrievable with zero size
    const cache = new MemoryLruCache(0);

    cache.set('empty', '');

    expect(cache.get('empty')).toBe('');
    expect(cache.size()).toBe(0);
  });
});

describe('behavior — LRU eviction on budget overflow', () => {
  it('when the cache overflows, should evict the least recently touched entry', () => {
    // given: an 8-byte cache holding two 4-byte entries in insertion order
    // when: a third entry is inserted that overflows the budget
    // then: the oldest entry is gone and the newer entries remain
    const cache = new MemoryLruCache(8);
    cache.set('a', '1234');
    cache.set('b', '1234');

    cache.set('c', '1234');

    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBe('1234');
    expect(cache.get('c')).toBe('1234');
    expect(cache.size()).toBe(8);
  });

  it('when a single insert overflows by more than one entry, should loop until it fits', () => {
    // given: a 10-byte cache holding two 4-byte entries
    // when: an 8-byte entry is inserted, requiring two evictions to fit
    // then: both earlier entries are evicted and only the new entry remains
    const cache = new MemoryLruCache(10);
    cache.set('a', '1234');
    cache.set('b', '1234');

    cache.set('c', '12345678');

    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('c')).toBe('12345678');
    expect(cache.size()).toBe(8);
  });

  it('when one entry is read, should refresh its recency so the next eviction skips it', () => {
    // given: an 8-byte cache holding two 4-byte entries
    // when: the first key is read and a new entry is inserted
    // then: the unread second key is evicted instead of the refreshed first key
    const cache = new MemoryLruCache(8);
    cache.set('a', 'aaaa');
    cache.set('b', 'bbbb');

    expect(cache.get('a')).toBe('aaaa');
    cache.set('c', 'cccc');

    expect(cache.get('a')).toBe('aaaa');
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('c')).toBe('cccc');
    expect(cache.size()).toBe(8);
  });

  it('when a value is larger than the budget, should evict every existing entry and keep only it', () => {
    // given: a 10-byte cache holding two entries
    // when: an oversized 15-byte value is inserted
    // then: prior entries are gone and only the oversized value remains
    const cache = new MemoryLruCache(10);
    cache.set('a', '1234');
    cache.set('b', '5678');

    cache.set('big', '123456789012345');

    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('big')).toBe('123456789012345');
    expect(cache.size()).toBe(15);
  });

  it('when two oversized values are inserted consecutively, should not accumulate them', () => {
    // given: a 4-byte cache holding one value
    // when: two different oversized values are inserted one after the other
    // then: the second replaces the first so only one key is stored
    const cache = new MemoryLruCache(4);
    cache.set('a', 'aa');

    cache.set('first', '123456');
    cache.set('second', 'abcdef');

    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('first')).toBeUndefined();
    expect(cache.get('second')).toBe('abcdef');
    expect(cache.size()).toBe(6);
  });

  it('when a normal insert follows an oversized one, should evict the oversized entry to fit', () => {
    // given: a 4-byte cache left holding a 10-byte oversized entry
    // when: a normal 4-byte entry is inserted
    // then: the oversized entry is evicted and the cache fits its budget again
    const cache = new MemoryLruCache(4);
    cache.set('big', '1234567890');
    expect(cache.size()).toBe(10);

    cache.set('small', 'abcd');

    expect(cache.get('big')).toBeUndefined();
    expect(cache.get('small')).toBe('abcd');
    expect(cache.size()).toBe(4);
  });

  it('when deleting entries, should ignore missing keys and free bytes for present keys', () => {
    // given: a cache holding two keys
    // when: a missing key and then a present key are deleted
    // then: the missing delete is a no-op while the present delete frees its bytes
    const cache = new MemoryLruCache(20);
    cache.set('a', '1234');
    cache.set('b', '123456');

    cache.delete('missing');
    expect(cache.size()).toBe(10);

    cache.delete('a');
    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBe('123456');
    expect(cache.size()).toBe(6);
  });
});

describe('render — observable cache surface', () => {
  it('when a missing key is read, should return undefined and leave the cache unchanged', () => {
    // given: an empty cache with a 10-byte budget
    // when: a never-inserted key is read twice
    // then: both reads return undefined and size stays zero
    const cache = new MemoryLruCache(10);

    expect(cache.get('nope')).toBeUndefined();
    expect(cache.get('nope')).toBeUndefined();
    expect(cache.size()).toBe(0);
  });
});
