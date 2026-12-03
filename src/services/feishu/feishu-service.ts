/**
 * Public surface of the read-only Feishu service.
 *
 * The implementation is split by concern so each module stays below the
 * repository's file-size cap; importers keep using this stable entry point.
 */
export type { FeishuDeps } from './feishu-runtime.js';
export {
  connectFeishu,
  getFeishuStatus,
  type FeishuConnectData,
  type FeishuConnectOptions,
  type FeishuStatusData
} from './feishu-status-connect.js';
export {
  listFeishuTasks,
  readFeishuDoc,
  type FeishuDocData,
  type FeishuTask,
  type FeishuTasksData
} from './feishu-doc-tasks.js';
