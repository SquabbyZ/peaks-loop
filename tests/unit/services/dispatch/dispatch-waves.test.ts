// tests/unit/services/dispatch/dispatch-waves.test.ts
//
// Memory-aware wave sizing for `--from-dag`. Contract:
//   - `chunkWaves` keeps the pre-existing single chunk when the cap is
//     undefined or below 1, and otherwise splits consecutive waves of at
//     most the cap, with an empty input producing no waves;
//   - `systemSnapshot` always returns the same three keys and zeroes a
//     non-finite or negative measurement;
//   - `memoryWarning` returns advice below the documented floor and null at
//     or above it.
//
// Dimensions covered: behavior, render, a11y (the warning is human text).
// Omitted: integration — the module is pure, with no fs / process / clock.

import { describe, expect, it } from 'vitest';
import { declareDimensions } from '../../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/services/dispatch/dispatch-waves.test.ts',
  ['behavior', 'render', 'a11y'],
  [{ dim: 'integration', reason: 'pure module, no fs / process / network / clock boundary' }]
);

import {
  FREE_MEMORY_FLOOR_MB,
  chunkWaves,
  memoryWarning,
  systemSnapshot
} from '~/src/services/dispatch/dispatch-waves';

describe('behavior — chunkWaves', () => {
  it('when the input is empty, should emit no waves', () => {
    // given: no items and a positive cap
    // when:  chunkWaves runs
    // then:  the result is empty rather than one empty wave
    expect(chunkWaves([], 2)).toEqual([]);
    expect(chunkWaves([], undefined)).toEqual([]);
  });

  it('when the cap is undefined, should keep all items in one chunk', () => {
    // given: three items and no cap (the pre-flag call shape)
    // when:  chunkWaves runs
    // then:  the pre-existing single wave is preserved
    expect(chunkWaves(['a', 'b', 'c'], undefined)).toEqual([['a', 'b', 'c']]);
  });

  it('when the cap is below 1, should keep all items in one chunk', () => {
    // given: three items and caps of 0 and a negative number
    // when:  chunkWaves runs
    // then:  an unhonourable cap does not drop items
    expect(chunkWaves(['a', 'b', 'c'], 0)).toEqual([['a', 'b', 'c']]);
    expect(chunkWaves(['a', 'b', 'c'], -5)).toEqual([['a', 'b', 'c']]);
  });

  it('when the cap is non-finite, should keep all items in one chunk', () => {
    // given: three items and NaN / Infinity caps
    // when:  chunkWaves runs
    // then:  neither hangs nor invents waves
    expect(chunkWaves(['a', 'b', 'c'], Number.NaN)).toEqual([['a', 'b', 'c']]);
    expect(chunkWaves(['a', 'b', 'c'], Number.POSITIVE_INFINITY)).toEqual([['a', 'b', 'c']]);
  });

  it('when the items divide evenly, should emit every item exactly once', () => {
    // given: four items and a cap of 2
    // when:  chunkWaves runs
    // then:  two full waves, with no trailing empty chunk
    expect(chunkWaves([1, 2, 3, 4], 2)).toEqual([
      [1, 2],
      [3, 4]
    ]);
  });

  it('when the items leave a remainder, should put the remainder in a final smaller chunk', () => {
    // given: five items and a cap of 2
    // when:  chunkWaves runs
    // then:  chunks of 2, 2 and 1 in input order
    expect(chunkWaves([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('when the cap is fractional, should floor it so each wave truly holds at most the cap', () => {
    // given: five items and a cap of 2.5
    // when:  chunkWaves runs
    // then:  waves of two, not three
    expect(chunkWaves([1, 2, 3, 4, 5], 2.5)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('when the cap is 1, should serialize every item', () => {
    // given: three items and a cap of 1
    // when:  chunkWaves runs
    // then:  three single-item waves
    expect(chunkWaves(['a', 'b', 'c'], 1)).toEqual([['a'], ['b'], ['c']]);
  });
});

describe('behavior — systemSnapshot', () => {
  it('when every measurement is finite and non-negative, should round to whole megabytes', () => {
    // given: fractional megabyte and cpu measurements
    // when:  systemSnapshot normalises them
    // then:  each value is rounded, not truncated or scaled
    expect(systemSnapshot(1234.6, 16900.4, 16)).toEqual({
      freeMemMb: 1235,
      totalMemMb: 16900,
      cpuCount: 16
    });
  });

  it('when a measurement is negative, should zero it rather than keep a negative budget', () => {
    // given: negative free memory and cpu counts
    // when:  systemSnapshot normalises them
    // then:  the invalid values read as 0
    expect(systemSnapshot(-1, 16000, -8)).toEqual({
      freeMemMb: 0,
      totalMemMb: 16000,
      cpuCount: 0
    });
  });

  it('when a measurement is non-finite, should zero it', () => {
    // given: NaN and Infinity measurements
    // when:  systemSnapshot normalises them
    // then:  each unknown value reads as 0
    expect(systemSnapshot(Number.NaN, Number.POSITIVE_INFINITY, 4)).toEqual({
      freeMemMb: 0,
      totalMemMb: 0,
      cpuCount: 4
    });
  });

  it('when a measurement is exactly 0, should keep it as 0', () => {
    // given: a zero free-memory reading
    // when:  systemSnapshot normalises it
    // then:  zero stays zero
    expect(systemSnapshot(0, 0, 0)).toEqual({ freeMemMb: 0, totalMemMb: 0, cpuCount: 0 });
  });
});

describe('behavior — memoryWarning', () => {
  it('when free memory is below the floor, should warn', () => {
    // given: free memory one megabyte below the documented floor
    // when:  memoryWarning runs
    // then:  a warning is returned
    expect(memoryWarning(FREE_MEMORY_FLOOR_MB - 1)).not.toBeNull();
  });

  it('when free memory is exactly at the floor, should not warn', () => {
    // given: free memory equal to the floor
    // when:  memoryWarning runs
    // then:  the floor is acceptable, so the result is null
    expect(memoryWarning(FREE_MEMORY_FLOOR_MB)).toBeNull();
  });

  it('when free memory is above the floor, should not warn', () => {
    // given: plenty of free memory
    // when:  memoryWarning runs
    // then:  no advice is emitted
    expect(memoryWarning(FREE_MEMORY_FLOOR_MB + 8192)).toBeNull();
  });

  it('when the measurement is non-finite, should not warn', () => {
    // given: an unknown free-memory reading
    // when:  memoryWarning runs
    // then:  an unknown value is not a low value
    expect(memoryWarning(Number.NaN)).toBeNull();
  });
});

describe('render — the reported shapes', () => {
  it('when a snapshot is produced, should carry exactly the three documented keys', () => {
    // given: a valid measurement triple
    // when:  systemSnapshot builds the record
    // then:  the envelope can rely on the same three keys every time
    expect(Object.keys(systemSnapshot(1, 2, 3)).sort()).toEqual([
      'cpuCount',
      'freeMemMb',
      'totalMemMb'
    ]);
  });

  it('when items are chunked, should return an array of arrays in input order', () => {
    // given: four distinct items
    // when:  chunkWaves splits them
    // then:  flattening the result reproduces the input order
    const waves = chunkWaves(['a', 'b', 'c', 'd'], 3);
    expect(waves).toHaveLength(2);
    expect(waves.flat()).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('a11y — the human-facing warning text', () => {
  it('when the warning is emitted, should name the measured value, the floor and the remedy', () => {
    // given: a low free-memory reading
    // when:  memoryWarning renders its sentence
    // then:  a human can see the value, the floor and what to do
    const warning = memoryWarning(1024);
    expect(warning).toContain('1024 MB');
    expect(warning).toContain(`${FREE_MEMORY_FLOOR_MB} MB`);
    expect(warning).toContain('--max-concurrent');
  });
});
