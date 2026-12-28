/** Public surface of the migrated OCR 1.x family. */
export * from './ocr-18-language-routing.js';
export * from './ocr-18-allowlist.js';
export * from './ocr-18-multi.js';
export * from './ocr-multilang-adapter.js';
export * from './ocr-18-delegate-payload.js';
export * from './ocr-18-delegate-packet.js';
export * from './ocr-18-delegate-record.js';
export * from './detect-ocr-18.js';

export * from './ocr-18-acquire-types.js';
export {
  acquireCommandArgs,
  acquireCommandLine,
  resolveAcquireShell
} from './ocr-18-acquire-shell.js';
export * from './ocr-18-acquire-runners.js';
export {
  ACQUIRE_NETWORK_WARNING,
  acquireOcr18,
  acquireOcrLock,
  ocrAcquireLockPath,
  releaseOcrLock
} from './ocr-18-acquire.js';
