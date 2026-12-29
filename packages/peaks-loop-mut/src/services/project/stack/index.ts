/** Public surface of the shared project stack discovery module. */

export type {
  DiscoverProjectStackInput,
  MicroFrontendInfo,
  ProjectArea,
  ProjectEcosystem,
  ProjectStack
} from './types.js';

export { discoverProjectStack } from './discover.js';
export { detectMicroFrontend } from './microfrontend.js';
