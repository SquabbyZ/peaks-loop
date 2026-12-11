/**
 * Protocol constants for the pre-release sentinel.
 */

/* eslint-disable no-magic-numbers -- HTTP status codes and the timeout are protocol constants */
export const ATTEMPTS = 2;
export const TIMEOUT_MS = 10_000;
export const HTTP_OK = 200;
export const HTTP_UNAUTHORIZED = 401;
export const HTTP_FORBIDDEN = 403;
export const HTTP_NOT_FOUND = 404;
export const HTTP_SERVER_ERROR = 500;
export const RUN_ID_LENGTH = 8;
/* eslint-enable no-magic-numbers */

export const SECRET_QUERY_PARAM =
  /(?:^|[?&])(?:token|access_token|api_?key|secret|password|passwd|auth|authorization|signature|sig|credential)=/i;
