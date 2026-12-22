// tests/unit/services/design/screenshot-inventory.test.ts
//
// Branch coverage for the screenshot inventory: PNG/JPEG/WebP header parsing,
// containment (lexical and realpath), extension mapping, bounded reads and the
// stable failure codes.
//
// Dimensions:
//   - behavior:    header dimension parsing, safe path resolution and refusals
//   - render:      the ScreenshotInventoryEntry shape and digest
//   - integration: real temp files, directories, an oversized image and a junction
//   - a11y:        OMITTED — failures are structured codes/messages, not UI

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  inspectScreenshot,
  resolveInsideProject,
  SCREENSHOT_INVENTORY_CODES,
  SCREENSHOT_SIZE_CAP_BYTES
} from '../../../../src/services/design/screenshot-inventory.js';

declareDimensions(
  'tests/unit/services/design/screenshot-inventory.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'inspection failures are structured codes, not human-facing UI text' }]
);

let base: string;
let root: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'peaks-screenshot-'));
  root = join(base, 'project');
  mkdirSync(root, { recursive: true });
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

function writeShot(rel: string, bytes: Buffer | string): string {
  const full = join(root, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, bytes);
  return full;
}

function png(width: number, height: number): Buffer {
  const buf = Buffer.alloc(24);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(buf, 0);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function jpegWithSof(width: number, height: number): Buffer {
  const buf = Buffer.alloc(25);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0x00;
  buf[3] = 0xff;
  buf[4] = 0xe0;
  buf[5] = 0x00;
  buf[6] = 0x04;
  buf[9] = 0xff;
  buf[10] = 0xd0;
  buf[11] = 0xff;
  buf[12] = 0xff;
  buf[13] = 0xc0;
  buf[14] = 0x00;
  buf[15] = 0x0b;
  buf[16] = 0x08;
  buf.writeUInt16BE(height, 17);
  buf.writeUInt16BE(width, 19);
  return buf;
}

function webp(chunk: string, fill: (buf: Buffer) => void): Buffer {
  const buf = Buffer.alloc(40);
  buf.write('RIFF', 0, 'ascii');
  buf.write('WEBP', 8, 'ascii');
  buf.write(chunk, 12, 'ascii');
  fill(buf);
  return buf;
}

function linkDir(target: string, linkPath: string): boolean {
  try {
    symlinkSync(target, linkPath, 'junction');
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EPERM' || code === 'EACCES' || code === 'UNKNOWN') return false;
    throw error;
  }
}

function expectInvalid(raw: string, format: string): void {
  const result = inspectScreenshot(root, raw);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.failure.code).toBe(SCREENSHOT_INVENTORY_CODES.invalid);
    expect(result.failure.message).toContain(`Could not read ${format} dimensions from ${raw}.`);
  }
}

describe('behavior — PNG header parsing', () => {
  it('when a PNG header is well formed, should read big-endian width and height', () => {
    // given: a 24-byte PNG header with 640x480 dimensions
    // when: the screenshot is inspected
    // then: the format is png and both dimensions are returned
    writeShot('ok.png', png(640, 480));

    const result = inspectScreenshot(root, 'ok.png');

    expect(result).toMatchObject({
      ok: true,
      entry: { path: 'ok.png', width: 640, height: 480, format: 'png' }
    });
  });

  it('when a PNG header is short, mis-signed, lacks IHDR or has zero dimensions, should be invalid', () => {
    // given: PNG buffers that fail each guard in turn
    // when: each file is inspected
    // then: every variant reports the PNG invalid reason
    const shortPng = png(10, 10).subarray(0, 23);
    const badSignature = png(10, 10);
    badSignature[0] = 0;
    const badHeader = png(10, 10);
    badHeader.write('IHDX', 12, 'ascii');
    const variants: ReadonlyArray<[string, Buffer]> = [
      ['short.png', shortPng],
      ['signature.png', badSignature],
      ['ihdr.png', badHeader],
      ['zero-width.png', png(0, 10)],
      ['zero-height.png', png(10, 0)]
    ];
    variants.forEach(([name, bytes], index) => writeShot(`${index}-${name}`, bytes));

    variants.forEach(([name], index) => expectInvalid(`${index}-${name}`, 'PNG'));
  });
});

describe('behavior — JPEG marker parsing', () => {
  it('when a JPEG has stray bytes, a standalone RST and fill bytes before SOF0, should read dimensions', () => {
    // given: a JPEG marker stream exercising skip, standalone and fill handling
    // when: both are inspected
    // then: .jpg and .JPEG both map to jpeg with the SOF dimensions
    writeShot('photo.jpg', jpegWithSof(300, 200));
    writeShot('upper.JPEG', jpegWithSof(120, 80));

    const jpg = inspectScreenshot(root, 'photo.jpg');
    const upper = inspectScreenshot(root, 'upper.JPEG');

    expect(jpg).toMatchObject({ ok: true, entry: { width: 300, height: 200, format: 'jpeg' } });
    expect(upper).toMatchObject({ ok: true, entry: { width: 120, height: 80, format: 'jpeg' } });
  });

  it('when a JPEG marker stream is malformed or never reaches SOF, should be invalid', () => {
    // given: buffers covering short input, bad magic, trailing fill, segment bounds and SOF bounds
    // when: each file is inspected
    // then: every variant reports the JPEG invalid reason
    const badMagic = Buffer.from([0, 0, 0, 0]);
    const trailingFill = Buffer.from([0xff, 0xd8, 0xff, 0xff]);
    const noLengthRoom = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]);
    const shortLength = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01]);
    const overrun = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x20, 0, 0]);
    const shortSof = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x04, 0x08, 0x00]);
    const nonSof = Buffer.from([0xff, 0xd8, 0xff, 0xc4, 0x00, 0x04, 0, 0]);
    const lowMarker = Buffer.from([0xff, 0xd8, 0xff, 0x01, 0x00, 0x04, 0, 0]);
    const noSof = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0]);
    const variants: ReadonlyArray<[string, Buffer]> = [
      ['short.jpg', Buffer.from([0xff, 0xd8])],
      ['magic.jpg', badMagic],
      ['fill.jpg', trailingFill],
      ['nolen.jpg', noLengthRoom],
      ['shortlen.jpg', shortLength],
      ['overrun.jpg', overrun],
      ['shortsof.jpg', shortSof],
      ['dht.jpg', nonSof],
      ['low.jpg', lowMarker],
      ['nosof.jpg', noSof],
      ['zero.jpg', jpegWithSof(0, 100)]
    ];
    variants.forEach(([name, bytes], index) => writeShot(`${index}-${name}`, bytes));

    variants.forEach(([name], index) => expectInvalid(`${index}-${name}`, 'JPEG'));
  });
});

describe('behavior — WebP chunk parsing', () => {
  it('when WebP carries VP8X, VP8L or VP8 chunks, should read the format-specific dimensions', () => {
    // given: one valid buffer per supported WebP chunk
    // when: each file is inspected
    // then: each chunk type decodes its own width and height
    writeShot(
      'x.webp',
      webp('VP8X', (buf) => {
        buf.writeUIntLE(99, 24, 3);
        buf.writeUIntLE(49, 27, 3);
      })
    );
    writeShot(
      'l.webp',
      webp('VP8L', (buf) => {
        buf[20] = 0x2f;
        buf.writeUInt32LE(9 | (19 << 14), 21);
      })
    );
    writeShot(
      'v.webp',
      webp('VP8 ', (buf) => {
        buf.writeUInt16LE(320, 26);
        buf.writeUInt16LE(240, 28);
      })
    );

    const vp8x = inspectScreenshot(root, 'x.webp');
    const vp8l = inspectScreenshot(root, 'l.webp');
    const vp8 = inspectScreenshot(root, 'v.webp');

    expect(vp8x).toMatchObject({ ok: true, entry: { width: 100, height: 50, format: 'webp' } });
    expect(vp8l).toMatchObject({ ok: true, entry: { width: 10, height: 20, format: 'webp' } });
    expect(vp8).toMatchObject({ ok: true, entry: { width: 320, height: 240, format: 'webp' } });
  });

  it('when a WebP header is short or fails its container and chunk checks, should be invalid', () => {
    // given: buffers for each WebP guard
    // when: each file is inspected
    // then: every variant reports the WEBP invalid reason
    const badRiff = webp('VP8X', () => {});
    badRiff.write('NOPE', 0, 'ascii');
    const badWebp = webp('VP8X', () => {});
    badWebp.write('WEBX', 8, 'ascii');
    const badVp8l = webp('VP8L', (buf) => {
      buf[20] = 0x2e;
    });
    const zeroVp8 = webp('VP8 ', () => {});
    const variants: ReadonlyArray<[string, Buffer]> = [
      ['short.webp', Buffer.alloc(29)],
      ['riff.webp', badRiff],
      ['webp.webp', badWebp],
      ['chunk.webp', webp('XXXX', () => {})],
      ['vp8l.webp', badVp8l],
      ['zero.webp', zeroVp8]
    ];
    variants.forEach(([name, bytes], index) => writeShot(`${index}-${name}`, bytes));

    variants.forEach(([name], index) => expectInvalid(`${index}-${name}`, 'WEBP'));
  });
});

describe('behavior — containment and extension checks', () => {
  it('when raw paths are empty, NUL-bearing or escaping, should return null', () => {
    // given: a project root and several unsafe raw paths
    // when: resolveInsideProject is called on each
    // then: every unsafe path returns null, while safe dot paths resolve
    expect(resolveInsideProject(root, '')).toBeNull();
    expect(resolveInsideProject(root, 'a\0b.png')).toBeNull();
    expect(resolveInsideProject(root, '../escape.png')).toBeNull();
    expect(resolveInsideProject(root, 'sub/../../escape.png')).toBeNull();
    expect(resolveInsideProject(root, '.')).toBeNull();
    expect(resolveInsideProject(root, '..')).toBeNull();
    expect(resolveInsideProject(root, join(base, 'outside.png'))).toBeNull();
    expect(resolveInsideProject(root, 'sub/../ok.png')).toBe(resolve(root, 'ok.png'));
    expect(resolveInsideProject(root, '..literal.png')).toBe(resolve(root, '..literal.png'));
    if (process.platform === 'win32') {
      expect(resolveInsideProject(root, 'Z:/x.png')).toBeNull();
    }
  });

  it('when a root or file is absent, should fall back to the lexical containment result', () => {
    // given: an existing file, an absent root and an absent file under an existing root
    // when: resolveInsideProject resolves each
    // then: existing paths realpath inside and absent roots return the lexical absolute path
    writeShot('exists.png', png(1, 1));
    const absentRoot = join(root, 'no-such-root');

    expect(resolveInsideProject(root, 'exists.png')).toBe(resolve(root, 'exists.png'));
    expect(resolveInsideProject(absentRoot, 'maybe.png')).toBe(resolve(absentRoot, 'maybe.png'));
    expect(resolveInsideProject(root, 'absent.png')).toBe(resolve(root, 'absent.png'));
  });

  it('when a directory junction escapes the root, should reject a file reached through it', () => {
    // given: an outside directory with an image and a junction inside the project
    // when: resolveInsideProject is asked for a file through the junction
    // then: realpath containment rejects it
    const outside = join(base, 'outside');
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'out.png'), png(5, 5));
    const linkPath = join(root, 'link');
    if (!linkDir(outside, linkPath)) {
      expect(linkPath).toContain('link');
      return;
    }

    expect(resolveInsideProject(root, 'link/out.png')).toBeNull();
  });

  it('when a path is unsafe or the extension is unsupported, should fail with the stable codes', () => {
    // given: unsafe paths, an unsupported extension and a file with no extension
    // when: each is inspected
    // then: unsafe paths and unsupported extensions get their distinct codes
    writeShot('pic.gif', 'GIF89a');
    writeShot('noext', 'x');

    const unsafe = inspectScreenshot(root, '../escape.png');
    const nul = inspectScreenshot(root, 'a\0b.png');
    const gif = inspectScreenshot(root, 'pic.gif');
    const noext = inspectScreenshot(root, 'noext');

    expect(unsafe).toMatchObject({
      ok: false,
      failure: { code: SCREENSHOT_INVENTORY_CODES.pathUnsafe }
    });
    expect(nul).toMatchObject({
      ok: false,
      failure: { code: SCREENSHOT_INVENTORY_CODES.pathUnsafe }
    });
    expect(gif).toMatchObject({
      ok: false,
      failure: { code: SCREENSHOT_INVENTORY_CODES.unsupported }
    });
    if (!gif.ok) expect(gif.failure.message).toContain('.png, .jpg, .jpeg or .webp');
    expect(noext).toMatchObject({
      ok: false,
      failure: { code: SCREENSHOT_INVENTORY_CODES.unsupported }
    });
  });
});

describe('render — inventory entry shape', () => {
  it('when a valid screenshot is inspected, should return normalized path, digest and byte size', () => {
    // given: a 640x480 PNG under a nested directory, addressed with a dot segment
    // when: it is inspected
    // then: the entry has a POSIX relative path, sha256, byte count and dimensions
    const bytes = png(640, 480);
    writeShot('shots/app.png', bytes);
    const expectedHash = createHash('sha256').update(bytes).digest('hex');

    const result = inspectScreenshot(root, 'shots/./app.png');

    expect(result).toEqual({
      ok: true,
      entry: {
        path: 'shots/app.png',
        sha256: expectedHash,
        bytes: bytes.length,
        width: 640,
        height: 480,
        format: 'png'
      }
    });
  });
});

describe('integration — bounded reads and filesystem failures', () => {
  it('when a screenshot is missing or is a directory, should report unreadable', () => {
    // given: a missing path and a directory named like a screenshot
    // when: each is inspected
    // then: both carry the unreadable code with distinct messages
    mkdirSync(join(root, 'dir.png'));

    const missing = inspectScreenshot(root, 'missing.png');
    const dir = inspectScreenshot(root, 'dir.png');

    expect(missing).toMatchObject({
      ok: false,
      failure: {
        code: SCREENSHOT_INVENTORY_CODES.unreadable,
        message: 'Screenshot could not be read: missing.png'
      }
    });
    expect(dir).toMatchObject({
      ok: false,
      failure: {
        code: SCREENSHOT_INVENTORY_CODES.unreadable,
        message: 'Not a file: dir.png'
      }
    });
  });

  it('when a screenshot is empty, should report invalid rather than unreadable', () => {
    // given: a zero-byte .png file
    // when: it is inspected
    // then: the bounded read refuses empty content as invalid
    writeShot('empty.png', '');

    const result = inspectScreenshot(root, 'empty.png');

    expect(result).toMatchObject({
      ok: false,
      failure: {
        code: SCREENSHOT_INVENTORY_CODES.invalid,
        message: 'Screenshot is empty or too large: empty.png'
      }
    });
  });

  it('when a screenshot exceeds the size cap, should refuse it before reading', () => {
    // given: a PNG file one byte over the 2 MiB cap
    // when: it is inspected
    // then: the too-large code names both the actual size and the cap
    const oversized = SCREENSHOT_SIZE_CAP_BYTES + 1;
    writeShot('big.png', Buffer.alloc(oversized));

    const result = inspectScreenshot(root, 'big.png');

    expect(result).toMatchObject({
      ok: false,
      failure: { code: SCREENSHOT_INVENTORY_CODES.tooLarge }
    });
    if (!result.ok) {
      expect(result.failure.message).toContain(`${oversized} bytes`);
      expect(result.failure.message).toContain(`${SCREENSHOT_SIZE_CAP_BYTES}`);
    }
  });

  it('when a file has a supported extension but a broken header, should report invalid', () => {
    // given: arbitrary non-image bytes named with a .png extension
    // when: it is inspected
    // then: the header parser refuses it as invalid
    writeShot('bad.png', Buffer.from('not a png at all, just padding bytes'));

    const result = inspectScreenshot(root, 'bad.png');

    expectInvalid('bad.png', 'PNG');
    expect(result.ok).toBe(false);
  });
});
