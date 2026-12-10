// tests/unit/design/prototype-source.test.ts
//
// The prototype source policy: local HTML/PNG, loopback, an explicitly
// allowlisted LAN host, and the addresses no allowlist may ever reach.
//
// Dimensions covered:
//   - behavior:    the URL/file classification matrix
//   - integration: real files on disk and the shared screenshot reader
//   - a11y:        every refusal is a stable code with a sentence
//   - render:      omitted — the module returns a value, not printed output
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { rgbPng } from './_png-bytes.js';
import {
  PROTOTYPE_SOURCE_CODES,
  classifyPrototypeSource,
  shouldAllowRequest
} from '../../../src/services/design/prototype/prototype-source.js';

declareDimensions(
  'tests/unit/design/prototype-source.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the module returns a classified value, not printed output' }]
);

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-prototype-source-'));
  roots.push(root);
  return root;
}

function write(root: string, name: string, body: Buffer | string): string {
  writeFileSync(join(root, name), body);
  return name;
}

function png(): Buffer {
  return rgbPng({ width: 40, height: 20, pixel: () => [255, 255, 255] });
}

describe('Scenario: behavior — URL classification', () => {
  it('when a loopback URL is classified, should return a url source', () => {
    // given: a local prototype preview
    // when: the source is classified
    // then: it is a url source that knows it is loopback
    const result = classifyPrototypeSource({
      projectRoot: project(),
      value: 'http://localhost:5173/'
    });
    expect(result.ok).toBe(true);
    if (result.ok && result.kind === 'url') {
      expect(result.loopback).toBe(true);
      expect(result.allowedPrivate).toBe(false);
    }
  });

  it('when a LAN host is not allowlisted, should refuse it as private and accept it once listed', () => {
    // given: a LAN URL and an empty allowlist, then the same URL with its host listed
    // when: the source is classified twice
    // then: the first is refused and the second records the explicit exemption
    const refused = classifyPrototypeSource({
      projectRoot: project(),
      value: 'http://192.168.1.10:3000/'
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.code).toBe(PROTOTYPE_SOURCE_CODES.urlPrivate);

    const allowed = classifyPrototypeSource({
      projectRoot: project(),
      value: 'http://192.168.1.10:3000/',
      allowPrivateHosts: ['192.168.1.10']
    });
    expect(allowed.ok).toBe(true);
    if (allowed.ok && allowed.kind === 'url') expect(allowed.allowedPrivate).toBe(true);
  });

  it('when a metadata or link-local host is allowlisted, should still refuse it as unsafe', () => {
    // given: a metadata URL whose exact host is listed
    // when: the source is classified
    // then: it is refused before the allowlist is read
    const result = classifyPrototypeSource({
      projectRoot: project(),
      value: 'http://169.254.169.254/latest/meta-data',
      allowPrivateHosts: ['169.254.169.254']
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(PROTOTYPE_SOURCE_CODES.urlUnsafe);
  });

  it('when the unspecified and IPv4-mapped metadata addresses are allowlisted, should refuse both', () => {
    // given: 0.0.0.0 and an IPv4-mapped metadata literal, both listed
    // when: each is classified
    // then: neither is laundered by the allowlist
    for (const value of ['http://0.0.0.0:3000/', 'http://[::ffff:a9fe:a9fe]/']) {
      const result = classifyPrototypeSource({
        projectRoot: project(),
        value,
        allowPrivateHosts: ['0.0.0.0', '::ffff:a9fe:a9fe']
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe(PROTOTYPE_SOURCE_CODES.urlUnsafe);
    }
  });

  it('when a public HTTPS URL is classified, should defer it with a next action', () => {
    // given: a public prototype link
    // when: the source is classified
    // then: it is deferred and the refusal names what to do instead
    const result = classifyPrototypeSource({
      projectRoot: project(),
      value: 'https://example.com/p'
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe(PROTOTYPE_SOURCE_CODES.publicDeferred);
      expect(result.actions.length).toBeGreaterThan(0);
    }
  });

  it('when a URL carries credentials, should refuse it as unsafe', () => {
    // given: a URL with a user and password
    // when: the source is classified
    // then: it is refused before any capture
    const result = classifyPrototypeSource({
      projectRoot: project(),
      value: 'http://user:pass@localhost:5173/'
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(PROTOTYPE_SOURCE_CODES.urlUnsafe);
  });

  it('when a non-http scheme is classified, should refuse it as unsafe', () => {
    // given: a file URL
    // when: the source is classified
    // then: only http(s) URLs are admitted
    const result = classifyPrototypeSource({
      projectRoot: project(),
      value: 'file:///etc/passwd'
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(PROTOTYPE_SOURCE_CODES.urlUnsafe);
  });

  it('when a .local host is allowlisted, should treat it as a private host', () => {
    // given: a mDNS host with and without its exact allowlist entry
    // when: each is classified
    // then: the first is refused and the second records the exemption
    const refused = classifyPrototypeSource({
      projectRoot: project(),
      value: 'http://printer.local:631/'
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.code).toBe(PROTOTYPE_SOURCE_CODES.urlPrivate);

    const allowed = classifyPrototypeSource({
      projectRoot: project(),
      value: 'http://printer.local:631/',
      allowPrivateHosts: ['printer.local']
    });
    expect(allowed.ok).toBe(true);
  });

  it('when a public IP literal is classified, should defer it like any public URL', () => {
    // given: a public address as the prototype
    // when: the source is classified
    // then: phase 1 defers it instead of fetching it
    const result = classifyPrototypeSource({ projectRoot: project(), value: 'http://8.8.8.8/' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(PROTOTYPE_SOURCE_CODES.publicDeferred);
  });
});

describe('Scenario: integration — local files on disk', () => {
  it('when a local HTML file is classified, should return its bytes and sha256', () => {
    // given: an HTML document inside the project
    // when: the source is classified
    // then: it is an html source with a 64-character digest
    const root = project();
    const name = write(root, 'index.html', '<!doctype html><title>Prototype</title>');
    const result = classifyPrototypeSource({ projectRoot: root, value: name });
    expect(result.ok).toBe(true);
    if (result.ok && result.kind === 'html') {
      expect(result.bytes.toString('utf8')).toContain('Prototype');
      expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  it('when a path escapes the project, should refuse it as path-unsafe', () => {
    // given: a traversal value
    // when: the source is classified
    // then: it is refused without reading outside the project
    const result = classifyPrototypeSource({ projectRoot: project(), value: '../escape.html' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(PROTOTYPE_SOURCE_CODES.pathUnsafe);
  });

  it('when a PNG is classified, should report its dimensions and format', () => {
    // given: a 40x20 PNG inside the project
    // when: the source is classified
    // then: it is an image source with the header dimensions
    const root = project();
    const name = write(root, 'prototype.png', png());
    const result = classifyPrototypeSource({ projectRoot: root, value: name });
    expect(result.ok).toBe(true);
    if (result.ok && result.kind === 'image') {
      expect(result.width).toBe(40);
      expect(result.height).toBe(20);
      expect(result.format).toBe('png');
    }
  });

  it('when an unsupported extension is classified, should refuse it as unsupported', () => {
    // given: a PDF named as the prototype
    // when: the source is classified
    // then: the extension is named as unsupported
    const root = project();
    const name = write(root, 'prototype.pdf', '%PDF-1.4');
    const result = classifyPrototypeSource({ projectRoot: root, value: name });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(PROTOTYPE_SOURCE_CODES.unsupported);
  });

  it('when an HTML file is over the cap, should refuse it unread', () => {
    // given: an HTML file just over 5 MiB
    // when: the source is classified
    // then: it is refused as too large
    const root = project();
    const name = write(root, 'huge.html', Buffer.alloc(5 * 1024 * 1024 + 1, 0x61));
    const result = classifyPrototypeSource({ projectRoot: root, value: name });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(PROTOTYPE_SOURCE_CODES.tooLarge);
  });

  it('when a directory is named as the prototype, should refuse it as path-unsafe', () => {
    // given: a directory called like a document
    // when: the source is classified
    // then: it is refused because it is not a file
    const root = project();
    mkdirSync(join(root, 'fake.html'));
    const result = classifyPrototypeSource({ projectRoot: root, value: 'fake.html' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(PROTOTYPE_SOURCE_CODES.pathUnsafe);
  });
});

describe('Scenario: a11y — in-page request policy and refusal text', () => {
  it('when subresources are requested, should allow loopback and public hosts and abort private ones', () => {
    // given: a capture allowlisting one LAN host
    // when: four request URLs are judged
    // then: only the allowlisted LAN host and the public host proceed
    expect(shouldAllowRequest('http://localhost:5173/app.css', [])).toBe(true);
    expect(shouldAllowRequest('http://192.168.1.10:3000/app.css', ['192.168.1.10'])).toBe(true);
    expect(shouldAllowRequest('http://192.168.1.10:3000/app.css', [])).toBe(false);
    expect(shouldAllowRequest('https://cdn.example.com/app.css', [])).toBe(true);
  });

  it('when a metadata subresource is allowlisted, should still abort it', () => {
    // given: a metadata request and an allowlisted metadata host
    // when: the request is judged
    // then: it is aborted
    expect(shouldAllowRequest('http://169.254.169.254/latest/meta-data', ['169.254.169.254'])).toBe(
      false
    );
  });

  it('when a refusal is produced, should carry a stable code and a sentence', () => {
    // given: a private URL without its exemption
    // when: the source is classified
    // then: the code is one of the declared constants and the message is not empty
    const result = classifyPrototypeSource({
      projectRoot: project(),
      value: 'http://192.168.1.10:3000/'
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(Object.values(PROTOTYPE_SOURCE_CODES)).toContain(result.code);
      expect(result.message.length).toBeGreaterThan(0);
    }
  });
});
