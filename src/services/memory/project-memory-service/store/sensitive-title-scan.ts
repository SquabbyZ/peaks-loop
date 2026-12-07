/**
 * The PROSE predicate for `memory.title`.
 *
 * WHY THE TITLE CHECK EXISTS AT ALL (it is not redundant with the content
 * scanner). `hasSensitiveMemoryContent` looks for a credential *value*: its
 * first pattern needs a `:` or `=`, so a title that is nothing but `apiKey`
 * carries no value and slips past it. The title scan is the only rule that can
 * see "the title IS a credential name" — so this check was kept, and only its
 * predicate was replaced.
 *
 * WHY IT DOES NOT REUSE `isSensitiveConfigPath`. That predicate answers "is
 * this a CONFIG KEY", and it answers by SUBSTRING: `includes('auth')` is true
 * for `authority`, `author`, `unauthorized`. On a prose title it is a false
 * refusal the author cannot see the cause of.
 *
 * HOW IT MATCHES. The title is cut into alphanumeric segments (camelCase
 * boundaries included) and a match is a CONTIGUOUS RUN of segments whose
 * concatenation is one of the terms below. Runs — not single words — are what
 * keep the credential-name spellings a substring check caught and a naive
 * word-per-word check would lose: `private_key`, `api key`, `myApiKey` and
 * `access token` all still match, while `authority`, `author`, `tokenizer`,
 * `secretary` and `credentialed` do not.
 *
 * The residual narrowing is named rather than hidden: an UNSEPARATED compound
 * with a term buried mid-word (`mysecretstuff`) no longer matches. That is the
 * same class as the false refusals above — a word containing `secret` is not a
 * credential term — and the memory body is scanned for values either way.
 *
 * The plural forms are listed explicitly instead of deriving them by stripping
 * a trailing `s` from each match: that rule would turn `secretaries` into
 * `secretarie` → `secret`, which is precisely the substring confusion this
 * predicate exists to end.
 */

const SENSITIVE_PROSE_TERMS: ReadonlySet<string> = new Set([
  'apikey',
  'apikeys',
  'accesskey',
  'accesskeys',
  'privatekey',
  'privatekeys',
  'secretkey',
  'secretkeys',
  'accesstoken',
  'accesstokens',
  'authtoken',
  'authtokens',
  'authkey',
  'authkeys',
  'refreshtoken',
  'refreshtokens',
  'token',
  'tokens',
  'secret',
  'secrets',
  'password',
  'passwords',
  'passwd',
  'bearer',
  'credential',
  'credentials'
]);

/** A lower→upper transition: the boundary between the words of `apiKey`. */
const CAMEL_CASE_BOUNDARY = /([a-z0-9])([A-Z])/g;

/** `myApiKey` → `['my', 'api', 'key']`; `private_key` → `['private', 'key']`. */
function proseSegments(text: string): string[] {
  return text
    .replace(CAMEL_CASE_BOUNDARY, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((segment) => segment.length > 0);
}

/**
 * The credential term this title contains (as a run of words), or `null`.
 *
 * Returns the MATCHED TERM rather than a boolean because the refusal message
 * names it: `title scan matched the credential term "apikey"` is actionable,
 * while "Refusing to store sensitive memory content" sent a user looking for a
 * secret that was not there. The returned string is a dictionary word from the
 * list above — never the title's own text, and never a value — so echoing it
 * into the error envelope cannot leak anything.
 */
export function findSensitiveMemoryTitleTerm(title: string): string | null {
  const segments = proseSegments(title);
  for (let start = 0; start < segments.length; start += 1) {
    let run = '';
    for (let end = start; end < segments.length; end += 1) {
      run += segments[end] as string;
      if (SENSITIVE_PROSE_TERMS.has(run)) return run;
    }
  }
  return null;
}
