/**
 * Frontmatter parser — copy of `src/shared/frontmatter.ts` from main peaks-loop.
 *
 * Duplicated into peaks-loop-mut to keep this package zero-dependency on the
 * main package (avoids circular workspace deps). The two files MUST stay in
 * sync. If `src/shared/frontmatter.ts` changes upstream, mirror the change
 * here. See `.peaks/_runtime/2026-07-17-session-1d5ac0/rd/slice-2-mut.md` §3.5
 * for the duplication rationale (frontmatter is a 176-LOC pure function with
 * no transitive deps; lift-into-shared-package is a future slice).
 */

export type SkillFrontmatter = {
  name: string;
  description: string;
  [key: string]: string;
};

const KEY_PATTERN = /^([A-Za-z0-9_.-]+):\s*(.*)$/;

/**
 * Flatten a nested YAML mapping (max 2 levels deep) into dotted keys.
 * `metadata:\n  appliesTo: v2.12.0+` → `metadata.appliesTo: v2.12.0+`.
 * `metadata:\n  sources:\n    - foo\n    - bar` →
 *   `metadata.sources: foo, bar`.
 *
 * Skills only use this shape for the `metadata:` block (v2.12.0
 * skill-versioning contract); deeper nesting is not currently emitted.
 */
interface FrontmatterChild {
  key: string;
  listItems: string[];
  grandChildren: string[];
}

/**
 * Consume one 2nd-level parent block (its `- item` lines) starting at
 * `startIndex` (the index of the sub-parent line itself).
 */
function readSubParentBlock(
  lines: string[],
  startIndex: number,
  subParent: string
): { child: FrontmatterChild; consumed: number } {
  const subList: string[] = [];
  let k = startIndex + 1;
  let subConsumed = 0;
  while (k < lines.length) {
    const gcLine = lines[k];
    if (gcLine === undefined || gcLine.trim().length === 0) break;
    const li = /^\s+-\s+(.+)$/.exec(gcLine);
    if (li && li[1] !== undefined) {
      subList.push(li[1].trim());
      subConsumed += 1;
      k += 1;
      continue;
    }
    break;
  }
  if (subList.length > 0) {
    return {
      child: { key: subParent, listItems: subList, grandChildren: [] },
      consumed: subConsumed + 1
    };
  }
  // Empty sub-parent; preserve as bare key (no value).
  return {
    child: { key: subParent, listItems: [], grandChildren: [] },
    consumed: subConsumed + 1
  };
}

/**
 * Collect the children of one top-level parent key, starting at `startIndex`.
 */
function collectParentChildren(
  lines: string[],
  startIndex: number,
  parent: string
): { children: FrontmatterChild[]; listItemsAtParent: string[]; consumed: number } {
  const children: FrontmatterChild[] = [];
  const listItemsAtParent: string[] = [];
  let grandTotalConsumed = 0;
  let j = startIndex;
  while (j < lines.length) {
    const childLine = lines[j];
    if (childLine === undefined || childLine.trim().length === 0) break;
    const subConsumed = collectSubParentChild(lines, j, children);
    if (subConsumed > 0) {
      grandTotalConsumed += subConsumed;
      j += subConsumed;
      continue;
    }
    if (collectDirectListItem(childLine, listItemsAtParent)) {
      grandTotalConsumed += 1;
      j += 1;
      continue;
    }
    if (collectScalarChild(childLine, parent, children)) {
      grandTotalConsumed += 1;
      j += 1;
      continue;
    }
    break;
  }
  return { children, listItemsAtParent, consumed: grandTotalConsumed };
}

// 2nd-level parent key (e.g. "  sources:") — recurse one level.
function collectSubParentChild(
  lines: string[],
  index: number,
  children: FrontmatterChild[]
): number {
  const childLine = lines[index];
  if (childLine === undefined) return 0;
  const subParentMatch = /^\s{2,}([A-Za-z0-9_-]+):\s*$/.exec(childLine);
  if (!subParentMatch || subParentMatch[1] === undefined) return 0;
  const { child, consumed } = readSubParentBlock(lines, index, subParentMatch[1]);
  children.push(child);
  return consumed;
}

// Direct list item under parent (no nested key).
function collectDirectListItem(line: string, listItemsAtParent: string[]): boolean {
  const directList = /^\s+-\s+(.+)$/.exec(line);
  if (directList && directList[1] !== undefined) {
    listItemsAtParent.push(directList[1].trim());
    return true;
  }
  return false;
}

// 2nd-level scalar key.
function collectScalarChild(line: string, parent: string, children: FrontmatterChild[]): boolean {
  const scalarMatch = /^\s{2,}([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
  if (scalarMatch && scalarMatch[1] !== undefined) {
    children.push({
      key: scalarMatch[1],
      listItems: [],
      grandChildren: [`${parent}.${scalarMatch[1]}: ${scalarMatch[2] ?? ''}`.trimEnd()]
    });
    return true;
  }
  return false;
}

function topLevelParentKey(line: string): string | null {
  const parentMatch = /^([A-Za-z0-9_-]+):\s*$/.exec(line);
  if (!parentMatch || parentMatch[1] === undefined) return null;
  return parentMatch[1];
}

function flattenChild(flat: string[], parent: string, child: FrontmatterChild): void {
  if (child.listItems.length > 0) {
    flat.push(`${parent}.${child.key}: ${child.listItems.join(', ')}`);
  } else if (child.grandChildren.length > 0) {
    flat.push(...child.grandChildren);
  } else {
    flat.push(`${parent}.${child.key}:`);
  }
}

function pushParentLines(
  flat: string[],
  parent: string,
  line: string,
  collected: { children: FrontmatterChild[]; listItemsAtParent: string[] }
): void {
  if (collected.listItemsAtParent.length > 0) {
    flat.push(`${parent}: ${collected.listItemsAtParent.join(', ')}`);
  } else if (collected.children.length > 0) {
    for (const child of collected.children) flattenChild(flat, parent, child);
  } else {
    flat.push(line);
  }
}

function flattenNestedFrontmatter(frontmatterLines: string[]): string[] {
  const flat: string[] = [];
  let i = 0;
  while (i < frontmatterLines.length) {
    const line = frontmatterLines[i];
    if (line === undefined) {
      i += 1;
      continue;
    }
    if (line.trim().length === 0) {
      flat.push(line);
      i += 1;
      continue;
    }
    const parent = topLevelParentKey(line);
    if (parent === null) {
      flat.push(line);
      i += 1;
      continue;
    }
    // Collect children (2nd-level keys OR list items OR a 2nd-level parent key).
    const collected = collectParentChildren(frontmatterLines, i + 1, parent);
    pushParentLines(flat, parent, line, collected);
    i += collected.consumed + 1;
  }
  return flat;
}

function blockScalarKey(line: string): string | null {
  const blockMatch = line.match(/^([A-Za-z0-9_-]+):\s*[|>]\s*$/);
  return blockMatch?.[1] ?? null;
}

function parseBlockLine(
  frontmatterLines: readonly string[],
  startIndex: number
): { value: string; consumed: number } {
  const blockLines: string[] = [];
  let index = startIndex;
  while (index < frontmatterLines.length) {
    const blockLine = frontmatterLines[index];
    if (blockLine && /^\S[^:]*:/.test(blockLine)) break;
    blockLines.push(blockLine?.replace(/^\s{2}/, '') ?? '');
    index += 1;
  }
  return { value: blockLines.join('\n').trim(), consumed: index - startIndex };
}

function parseScalarLine(line: string): { key: string; value: string } {
  const match = line.match(KEY_PATTERN);
  if (!match?.[1]) {
    throw new Error(`Invalid frontmatter line: ${line}`);
  }
  return { key: match[1], value: (match[2] ?? '').trim().replace(/^['"]|['"]$/g, '') };
}

function parseMetadataLines(frontmatterLines: readonly string[]): Record<string, string> {
  const metadata: Record<string, string> = {};
  for (let index = 0; index < frontmatterLines.length; index += 1) {
    const line = frontmatterLines[index];
    if (!line || line.trim().length === 0) {
      continue;
    }
    const blockKey = blockScalarKey(line);
    if (blockKey !== null) {
      const block = parseBlockLine(frontmatterLines, index + 1);
      metadata[blockKey] = block.value;
      index += block.consumed;
      continue;
    }
    const parsed = parseScalarLine(line);
    metadata[parsed.key] = parsed.value;
  }
  return metadata;
}

export function parseFrontmatter(markdown: string): SkillFrontmatter {
  const lines = markdown.split(/\r?\n/);

  if (lines[0] !== '---') {
    throw new Error('Missing YAML frontmatter opening marker');
  }

  const endIndex = lines.findIndex((line, index) => index > 0 && line === '---');
  if (endIndex === -1) {
    throw new Error('Missing YAML frontmatter closing marker');
  }

  const frontmatterLines = flattenNestedFrontmatter(lines.slice(1, endIndex));
  const metadata = parseMetadataLines(frontmatterLines);

  if (!metadata.name) {
    throw new Error('Missing required frontmatter field: name');
  }

  if (!metadata.description) {
    throw new Error('Missing required frontmatter field: description');
  }

  return metadata as SkillFrontmatter;
}
