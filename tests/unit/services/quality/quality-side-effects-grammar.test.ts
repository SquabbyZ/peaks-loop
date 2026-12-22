// tests/unit/services/quality/quality-side-effects-grammar.test.ts
//
// Behaviour-focused coverage for quality-side-effects-grammar.ts: binary name
// normalization, the shared SQL read-only grammar, psql/mysql flag parsing and
// every refusal family. Tests are pure functions over argument arrays.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  ALLOWED_BINARIES,
  REFUSED_BINARIES,
  binaryOf,
  mysqlRefusal,
  psqlRefusal
} from '../../../../src/services/quality/quality-side-effects-grammar.js';

declareDimensions('tests/unit/services/quality/quality-side-effects-grammar.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

describe('(render) exported binary tables and normalized names', () => {
  it('when binaryOf sees paths, extension case and no path, should normalize to the base name', () => {
    // given: bare, Unix path, Windows path and mixed-case .EXE spellings
    // when: binaryOf normalizes each argument
    // then: it returns the lowercase base name without .exe
    expect(binaryOf('psql')).toBe('psql');
    expect(binaryOf('/usr/bin/mysql')).toBe('mysql');
    expect(binaryOf('C:\\Program Files\\PostgreSQL\\bin\\PSQL.EXE')).toBe('psql');
    expect(binaryOf('redis-cli.exe')).toBe('redis-cli');
    expect(binaryOf('')).toBe('');
  });

  it('when the exported lists are read, should separate allowed clients from refused wrappers', () => {
    // given: the allow-list and refusal-list constants
    // when: they are inspected
    // then: allowed clients include psql/mysql and refused binaries include shells and interpreters
    expect(ALLOWED_BINARIES).toContain('psql');
    expect(ALLOWED_BINARIES).toContain('mysql');
    expect(ALLOWED_BINARIES).not.toContain('node');
    expect(REFUSED_BINARIES).toContain('node');
    expect(REFUSED_BINARIES).toContain('bash');
  });
});

describe('(behavior) psql argument parsing accepts read-only shapes and refuses the rest', () => {
  it('when the query starts with each read keyword, should accept it', () => {
    // given: one query per allowed starter keyword
    // when: psqlRefusal parses each single -c invocation
    // then: all five are accepted
    const queries = [
      'SELECT 1',
      'WITH x AS (SELECT 1) SELECT * FROM x',
      'SHOW TABLES',
      'EXPLAIN SELECT 1',
      'VALUES (1)'
    ];
    for (const query of queries) {
      expect(psqlRefusal('probe', ['-c', query])).toBeNull();
    }
  });

  it('when value flags, bool flags and a trailing semicolon are used, should accept the command', () => {
    // given: a full psql invocation with connection flags, bool flags and a semicolon-terminated query
    // when: psqlRefusal parses it
    // then: the command is accepted
    expect(
      psqlRefusal('probe', [
        '-h',
        'localhost',
        '-p',
        '5432',
        '-U',
        'user',
        '-d',
        'db',
        '-v',
        'x=y',
        '-t',
        '-A',
        '-X',
        '-q',
        '-w',
        '-W',
        '-c',
        'SELECT 1;'
      ])
    ).toBeNull();
  });

  it('when the query flag is inline with =, should accept the inline query', () => {
    // given: a psql --command=<query> argument
    // when: psqlRefusal parses it
    // then: the inline query is accepted
    expect(psqlRefusal('probe', ['--command=SELECT 1'])).toBeNull();
  });

  it('when a write-like word is actually a function call, should not treat it as a write verb', () => {
    // given: a SELECT that calls update(x)
    // when: psqlRefusal scans the query
    // then: the function-call spelling passes the write verb guard
    expect(psqlRefusal('probe', ['-c', 'SELECT update(x) FROM t'])).toBeNull();
  });

  it('when the query is empty, should refuse with the empty-query reason', () => {
    // given: a whitespace-only query
    // when: psqlRefusal parses it
    // then: it reports the empty query
    expect(psqlRefusal('probe', ['-c', '   '])).toBe('probe: the query is empty');
  });

  it('when the query does not start with a read keyword, should refuse with the starter list', () => {
    // given: an UPDATE statement
    // when: psqlRefusal validates the query start
    // then: it names the allowed starter keywords
    expect(psqlRefusal('probe', ['-c', 'UPDATE users SET x = 1'])).toBe(
      'probe: the query must start with SELECT, WITH, SHOW, EXPLAIN or VALUES'
    );
  });

  it('when the query contains a backslash command, should refuse it', () => {
    // given: a SELECT followed by a psql backslash command
    // when: psqlRefusal scans the query text
    // then: it refuses the backslash command
    expect(psqlRefusal('probe', ['-c', 'SELECT 1 \\g'])).toBe(
      'probe: a backslash command is not read-only'
    );
  });

  it('when the query contains a forbidden form, should name the uppercase form', () => {
    // given: SELECT ... FOR UPDATE, an INTO clause and a dblink call
    // when: psqlRefusal scans each query
    // then: the forbidden form and side-effecting function are named in uppercase
    expect(psqlRefusal('probe', ['-c', 'SELECT 1 FOR UPDATE'])).toBe(
      'probe: "FOR UPDATE" is not a read-only form'
    );
    expect(psqlRefusal('probe', ['-c', 'SELECT 1 INTO out'])).toBe(
      'probe: "INTO" is not a read-only form'
    );
    expect(psqlRefusal('probe', ['-c', "SELECT dblink('x')"])).toBe(
      'probe: "DBLINK" is a side-effecting function'
    );
  });

  it('when the query contains a write verb after a read prefix, should refuse naming the verb', () => {
    // given: a WITH query whose body deletes rows
    // when: psqlRefusal scans the query text
    // then: it names DELETE as the write verb
    expect(psqlRefusal('probe', ['-c', 'WITH x AS (SELECT 1) DELETE FROM t'])).toBe(
      'probe: the query contains the write verb "DELETE"'
    );
  });

  it('when the query carries two statements, should refuse a second statement', () => {
    // given: two SELECT statements and a double-semicolon form
    // when: psqlRefusal checks the statement count
    // then: both are refused with the single-statement reason
    expect(psqlRefusal('probe', ['-c', 'SELECT 1; SELECT 2'])).toBe(
      'probe: exactly one statement is allowed'
    );
    expect(psqlRefusal('probe', ['-c', 'SELECT 1;;'])).toBe(
      'probe: exactly one statement is allowed'
    );
  });

  it('when query flags are missing their value or more than one is given, should refuse', () => {
    // given: trailing -c, two -c queries, no query, and trailing --command
    // when: psqlRefusal parses each invocation
    // then: each refusal explains the query count or missing value
    expect(psqlRefusal('probe', ['-c'])).toBe('probe: -c needs a query');
    expect(psqlRefusal('probe', ['--command'])).toBe('probe: --command needs a query');
    expect(psqlRefusal('probe', ['-c', 'SELECT 1', '-c', 'SELECT 2'])).toBe(
      'probe: exactly one -c/-e query is required'
    );
    expect(psqlRefusal('probe', [])).toBe('probe: exactly one -c/-e query is required');
    expect(psqlRefusal('probe', ['--command='])).toBe('probe: the query is empty');
  });

  it('when an argument is empty, a value flag lacks its value, or a flag is forbidden, should refuse', () => {
    // given: empty arg, trailing -h, forbidden -f and forbidden -e
    // when: psqlRefusal parses each invocation
    // then: each refusal states the specific reason
    expect(psqlRefusal('probe', ['', '-c', 'SELECT 1'])).toBe('probe: an argument is empty');
    expect(psqlRefusal('probe', ['-h'])).toBe('probe: -h needs a value');
    expect(psqlRefusal('probe', ['-f', 'q.sql'])).toBe('probe: "-f" is an indirection, not a read');
    expect(psqlRefusal('probe', ['-e'])).toBe('probe: "-e" is an indirection, not a read');
  });

  it('when a flag is unknown, has an attached value or a positional is supplied, should refuse', () => {
    // given: unknown -Z, --command-other, -c=SELECT and a positional database name
    // when: psqlRefusal parses each invocation
    // then: unknown options are refused and psql allows no positionals
    expect(psqlRefusal('probe', ['-Z', '-c', 'SELECT 1'])).toBe(
      'probe: "-Z" is not an allowed read-only option'
    );
    expect(psqlRefusal('probe', ['--command-other', '-c', 'SELECT 1'])).toBe(
      'probe: "--command-other" is not an allowed read-only option'
    );
    expect(psqlRefusal('probe', ['-c=SELECT 1'])).toBe(
      'probe: "-c=SELECT 1" is not an allowed read-only option'
    );
    expect(psqlRefusal('probe', ['db', '-c', 'SELECT 1'])).toBe(
      'probe: an unexpected positional argument is not allowed'
    );
  });
});

describe('(behavior) mysql argument parsing allows one positional and blocks inline passwords', () => {
  it('when a mysql query uses execute flags and one positional database, should accept it', () => {
    // given: -e query with a positional database plus mysql value and bool flags
    // when: mysqlRefusal parses each invocation
    // then: both invocations are accepted
    expect(mysqlRefusal('probe', ['-e', 'SHOW TABLES', 'db1'])).toBeNull();
    expect(
      mysqlRefusal('probe', [
        '--host',
        'localhost',
        '--port',
        '3306',
        '--user',
        'u',
        '--database',
        'd',
        '--protocol',
        'tcp',
        '--ssl-mode',
        'REQUIRED',
        '--connect-timeout',
        '5',
        '--batch',
        '-B',
        '--raw',
        '-r',
        '--skip-column-names',
        '-N',
        '--silent',
        '-s',
        '--no-defaults',
        '--password',
        '-p',
        '--execute=SHOW TABLES'
      ])
    ).toBeNull();
  });

  it('when a mysql password is passed inline with -p or --password=, should refuse it', () => {
    // given: -psecret and --password=secret invocations
    // when: mysqlRefusal parses each invocation
    // then: both are refused with the environment-password guidance
    expect(mysqlRefusal('probe', ['-psecret', '-e', 'SELECT 1'])).toBe(
      'probe: an inline password is not allowed; use the environment'
    );
    expect(mysqlRefusal('probe', ['--password=secret', '-e', 'SELECT 1'])).toBe(
      'probe: an inline password is not allowed; use the environment'
    );
  });

  it('when mysql query flags are missing, duplicated or inline-empty, should refuse', () => {
    // given: trailing -e, two -e queries, empty inline --execute= and no arguments
    // when: mysqlRefusal parses each invocation
    // then: each refusal names the query requirement
    expect(mysqlRefusal('probe', ['-e'])).toBe('probe: -e needs a query');
    expect(mysqlRefusal('probe', ['--execute'])).toBe('probe: --execute needs a query');
    expect(mysqlRefusal('probe', ['-e', 'SELECT 1', '-e', 'SELECT 2'])).toBe(
      'probe: exactly one -c/-e query is required'
    );
    expect(mysqlRefusal('probe', ['--execute='])).toBe('probe: the query is empty');
    expect(mysqlRefusal('probe', [])).toBe('probe: exactly one -c/-e query is required');
  });

  it('when a mysql value flag lacks a value, a forbidden flag is used or two positionals exist, should refuse', () => {
    // given: trailing --host, forbidden --local-infile and two positional databases
    // when: mysqlRefusal parses each invocation
    // then: each refusal states the specific problem
    expect(mysqlRefusal('probe', ['--host'])).toBe('probe: --host needs a value');
    expect(mysqlRefusal('probe', ['--local-infile', '-e', 'SELECT 1'])).toBe(
      'probe: "--local-infile" is an indirection, not a read'
    );
    expect(mysqlRefusal('probe', ['-e', 'SELECT 1', 'db1', 'db2'])).toBe(
      'probe: an unexpected positional argument is not allowed'
    );
  });

  it('when mysql sees an unknown flag or unmatched inline option, should refuse it', () => {
    // given: unknown -Z and --execute-other arguments
    // when: mysqlRefusal parses each invocation
    // then: both are refused as not allowed read-only options
    expect(mysqlRefusal('probe', ['-Z', '-e', 'SELECT 1'])).toBe(
      'probe: "-Z" is not an allowed read-only option'
    );
    expect(mysqlRefusal('probe', ['--execute-other', '-e', 'SELECT 1'])).toBe(
      'probe: "--execute-other" is not an allowed read-only option'
    );
  });
});

describe('(integration) both clients enforce the same shared SQL grammar', () => {
  it('when the same safe and unsafe queries are passed to both clients, should agree', () => {
    // given: a safe SELECT and three unsafe queries
    // when: each client parses the same query through its own query flag
    // then: the safe query is accepted by both and each unsafe query is refused by both
    expect(psqlRefusal('probe', ['-c', 'SELECT 1'])).toBeNull();
    expect(mysqlRefusal('probe', ['-e', 'SELECT 1'])).toBeNull();
    const unsafe = [
      'DELETE FROM users',
      "SELECT dblink('x')",
      'SELECT 1; SELECT 2',
      'SELECT 1 \\g'
    ];
    for (const query of unsafe) {
      expect(psqlRefusal('probe', ['-c', query])).not.toBeNull();
      expect(mysqlRefusal('probe', ['-e', query])).not.toBeNull();
    }
  });
});

describe('(a11y) refusal messages name the probe label and the exact problem', () => {
  it('when each refusal is rendered, should prefix the label and use plain wording', () => {
    // given: a probe label and three distinct refusal families
    // when: the grammar produces refusal strings
    // then: every message begins with the label and describes the problem
    const messages = [
      psqlRefusal('inventory-db', ['-f', 'file.sql']),
      mysqlRefusal('inventory-db', ['-psecret', '-e', 'SELECT 1']),
      psqlRefusal('inventory-db', ['-c', 'SELECT 1; SELECT 2'])
    ];

    for (const message of messages) {
      expect(message).not.toBeNull();
      expect(message?.startsWith('inventory-db: ')).toBe(true);
    }
    expect(messages[0]).toContain('indirection, not a read');
    expect(messages[1]).toContain('use the environment');
    expect(messages[2]).toBe('inventory-db: exactly one statement is allowed');
  });
});
