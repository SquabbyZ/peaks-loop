/**
 * The vocabulary the prototype source policy shares: the classified shapes and
 * the stable refusal codes. Values only — no filesystem or network access.
 */
export type PrototypeSourceOk =
  | {
      ok: true;
      kind: 'html';
      ref: string;
      absolutePath: string;
      bytes: Buffer;
      sha256: string;
    }
  | {
      ok: true;
      kind: 'image';
      ref: string;
      absolutePath: string;
      bytes: Buffer;
      sha256: string;
      width: number;
      height: number;
      format: 'png' | 'jpeg' | 'webp';
    }
  | {
      ok: true;
      kind: 'url';
      ref: string;
      url: string;
      host: string;
      loopback: boolean;
      allowedPrivate: boolean;
    };

export type PrototypeSourceFailure = {
  ok: false;
  code: string;
  message: string;
  actions: string[];
};

export type PrototypeSource = PrototypeSourceOk | PrototypeSourceFailure;

export const PROTOTYPE_SOURCE_CODES = {
  usage: 'DESIGN_PROTOTYPE_USAGE',
  pathUnsafe: 'DESIGN_PROTOTYPE_PATH_UNSAFE',
  unsupported: 'DESIGN_PROTOTYPE_UNSUPPORTED',
  tooLarge: 'DESIGN_PROTOTYPE_TOO_LARGE',
  invalidImage: 'DESIGN_PROTOTYPE_INVALID_IMAGE',
  urlUnsafe: 'DESIGN_PROTOTYPE_URL_UNSAFE',
  urlPrivate: 'DESIGN_PROTOTYPE_URL_PRIVATE',
  publicDeferred: 'DESIGN_PROTOTYPE_URL_PUBLIC_DEFERRED'
} as const;

export function prototypeFailure(
  code: string,
  message: string,
  actions: string[] = []
): PrototypeSourceFailure {
  return { ok: false, code, message, actions };
}
