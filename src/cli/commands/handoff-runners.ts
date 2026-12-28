// src/cli/commands/handoff-runners.ts
//
// Action bodies for `peaks handoff init|write|show|verify|prompt`. The registrar
// in `handoff-commands.ts` owns only the command shape.
import {
  buildRolePrompt,
  createHandoff,
  handoffPath,
  readHandoff,
  summarizeHandoff,
  verifyHandoff,
  writeHandoffSection,
  type BuildRolePromptInput,
  type VerifyHandoffOptions
} from 'peaks-loop-mut';
import { ok } from 'peaks-loop-shared/result';

import { printResult, type ProgramIO } from '../cli-helpers.js';
import { resolveSessionId } from './share-identity.js';
import {
  normalizeRole,
  normalizeStatus,
  parseRequired,
  projectRootOf,
  readBody,
  readFeedbackLines,
  readOptionalFile,
  reportException,
  reportFailure,
  reportMissingHandoff,
  type HandoffInitOptions,
  type HandoffPromptOptions,
  type HandoffShowOptions,
  type HandoffVerifyCliOptions,
  type HandoffWriteOptions
} from './handoff-command-shared.js';

export function runHandoffInit(io: ProgramIO, options: HandoffInitOptions): void {
  const asJson = options.json === true;
  const projectRoot = projectRootOf(options);
  const sessionId = resolveSessionId(options, projectRoot);
  try {
    const doc = createHandoff({ projectRoot, sessionId, rid: options.rid });
    const path = handoffPath(projectRoot, sessionId, options.rid);
    printResult(
      io,
      ok(
        'handoff.init',
        {
          path,
          rid: doc.rid,
          sessionId: doc.sessionId,
          createdAt: doc.createdAt,
          sections: doc.sections.length
        },
        [],
        [
          `Write a section: peaks handoff write --rid ${options.rid} --section goal --owner rd --body @<file>`
        ]
      ),
      asJson
    );
  } catch (error: unknown) {
    reportException(io, 'handoff.init', error, asJson);
  }
}

export function runHandoffWrite(io: ProgramIO, options: HandoffWriteOptions): void {
  const asJson = options.json === true;
  const projectRoot = projectRootOf(options);
  const sessionId = resolveSessionId(options, projectRoot);
  try {
    const doc = writeHandoffSection({
      projectRoot,
      sessionId,
      rid: options.rid,
      id: options.section,
      owner: options.owner,
      status: normalizeStatus(options.status),
      body: readBody(options.body)
    });
    const section = doc.sections.find((entry) => entry.id === options.section);
    printResult(
      io,
      ok(
        'handoff.write',
        {
          path: handoffPath(projectRoot, sessionId, options.rid),
          rid: doc.rid,
          section
        },
        [],
        [`Verify it: peaks handoff verify --rid ${options.rid} --require ${options.section}`]
      ),
      asJson
    );
  } catch (error: unknown) {
    reportException(io, 'handoff.write', error, asJson);
  }
}

export function runHandoffShow(io: ProgramIO, options: HandoffShowOptions): void {
  const asJson = options.json === true;
  const projectRoot = projectRootOf(options);
  const sessionId = resolveSessionId(options, projectRoot);
  try {
    const doc = readHandoff({ projectRoot, sessionId, rid: options.rid });
    if (doc === null) {
      reportMissingHandoff(io, options, 'handoff.show', options.rid);
      return;
    }
    const path = handoffPath(projectRoot, sessionId, options.rid);
    if (options.summary === true) {
      printResult(
        io,
        ok(
          'handoff.show',
          { path, rid: doc.rid, sessionId: doc.sessionId, summary: summarizeHandoff(doc) },
          [],
          []
        ),
        asJson
      );
      return;
    }
    if (options.section !== undefined) {
      const section = doc.sections.find((entry) => entry.id === options.section);
      if (section === undefined) {
        reportFailure(io, {
          command: 'handoff.show',
          code: 'HANDOFF_SECTION_MISSING',
          message: `section "${options.section}" is not present in the handoff`,
          asJson,
          data: { rid: doc.rid, requestedSection: options.section }
        });
        return;
      }
      printResult(io, ok('handoff.show', { path, rid: doc.rid, section }, [], []), asJson);
      return;
    }
    printResult(io, ok('handoff.show', { path, ...doc }, [], []), asJson);
  } catch (error: unknown) {
    reportException(io, 'handoff.show', error, asJson);
  }
}

export function runHandoffVerify(io: ProgramIO, options: HandoffVerifyCliOptions): void {
  const asJson = options.json === true;
  const projectRoot = projectRootOf(options);
  const sessionId = resolveSessionId(options, projectRoot);
  try {
    const doc = readHandoff({ projectRoot, sessionId, rid: options.rid });
    if (doc === null) {
      reportMissingHandoff(io, options, 'handoff.verify', options.rid);
      return;
    }
    const requiredSections = parseRequired(options.require);
    const verifyOptions: VerifyHandoffOptions =
      requiredSections === undefined
        ? { expectedRid: options.rid }
        : { expectedRid: options.rid, requiredSections };
    const result = verifyHandoff(doc, verifyOptions);
    if (result.ok) {
      printResult(io, ok('handoff.verify', { ok: true, rid: doc.rid, errors: [] }, [], []), asJson);
      return;
    }
    reportFailure(io, {
      command: 'handoff.verify',
      code: 'HANDOFF_VERIFY_FAILED',
      message: `handoff verification failed with ${result.errors.length} error(s)`,
      asJson,
      data: { ok: false, rid: doc.rid, errors: result.errors },
      nextActions: result.errors.map(
        (entry) => `${entry.code}${entry.section ? ` [${entry.section}]` : ''}: ${entry.message}`
      )
    });
  } catch (error: unknown) {
    reportException(io, 'handoff.verify', error, asJson);
  }
}

export function runHandoffPrompt(io: ProgramIO, options: HandoffPromptOptions): void {
  const asJson = options.json === true;
  const projectRoot = projectRootOf(options);
  const sessionId = resolveSessionId(options, projectRoot);
  try {
    const doc = readHandoff({ projectRoot, sessionId, rid: options.rid });
    if (doc === null) {
      reportMissingHandoff(io, options, 'handoff.prompt', options.rid);
      return;
    }
    const errorFeedback = readFeedbackLines(options.errorFile);
    const extraContext = readOptionalFile(options.extraFile);
    const input: BuildRolePromptInput = {
      role: normalizeRole(options.role),
      handoff: doc,
      ...(errorFeedback !== undefined ? { errorFeedback } : {}),
      ...(extraContext !== undefined ? { extraContext } : {})
    };
    printResult(io, ok('handoff.prompt', buildRolePrompt(input), [], []), asJson);
  } catch (error: unknown) {
    reportException(io, 'handoff.prompt', error, asJson);
  }
}
