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
type ChildEntry = { key: string; listItems: string[]; grandChildren: string[] };

/**
 * Consume one nested sub-parent block (`  sources:` followed by `    - item`
 * lines). Returns null when the current line is not a sub-parent key.
 */
function collectSubParentBlock(
  lines: readonly string[],
  j: number
): { child: ChildEntry; consumed: number; next: number } | null {
  const childLine = lines[j];
  if (childLine === undefined) return null;
  // 2nd-level parent key (e.g. "  sources:") — recurse one level.
  const subParentMatch = /^\s{2,}([A-Za-z0-9_-]+):\s*$/.exec(childLine);
  if (!subParentMatch || subParentMatch[1] === undefined) return null;
  const subParent = subParentMatch[1];
  const subList: string[] = [];
  let k = j + 1;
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
  return {
    // Empty sub-parents are preserved as bare keys (no value).
    child: { key: subParent, listItems: subList, grandChildren: [] },
    consumed: subConsumed + 1,
    next: k
  };
}

/**
 * Collect the children (2nd-level keys, list items, or a 2nd-level parent key)
 * that belong to `parent`, starting at `start`.
 */
function collectChildren(
  lines: readonly string[],
  start: number,
  parent: string
): { children: ChildEntry[]; listItemsAtParent: string[]; consumed: number } {
  const children: ChildEntry[] = [];
  const listItemsAtParent: string[] = [];
  let consumed = 0;
  let j = start;
  while (j < lines.length) {
    const childLine = lines[j];
    if (childLine === undefined || childLine.trim().length === 0) break;
    const subBlock = collectSubParentBlock(lines, j);
    if (subBlock !== null) {
      children.push(subBlock.child);
      consumed += subBlock.consumed;
      j = subBlock.next;
      continue;
    }
    // Direct list item under parent (no nested key).
    const directList = /^\s+-\s+(.+)$/.exec(childLine);
    if (directList && directList[1] !== undefined) {
      listItemsAtParent.push(directList[1].trim());
      consumed += 1;
      j += 1;
      continue;
    }
    // 2nd-level scalar key.
    const scalarMatch = /^\s{2,}([A-Za-z0-9_-]+):\s*(.*)$/.exec(childLine);
    if (scalarMatch && scalarMatch[1] !== undefined) {
      children.push({
        key: scalarMatch[1],
        listItems: [],
        grandChildren: [`${parent}.${scalarMatch[1]}: ${scalarMatch[2] ?? ''}`.trimEnd()]
      });
      consumed += 1;
      j += 1;
      continue;
    }
    break;
  }
  return { children, listItemsAtParent, consumed };
}

function emitChildren(
  flat: string[],
  parent: string,
  line: string,
  {
    children,
    listItemsAtParent
  }: {
    children: readonly ChildEntry[];
    listItemsAtParent: readonly string[];
  }
): void {
  if (listItemsAtParent.length > 0) {
    flat.push(`${parent}: ${listItemsAtParent.join(', ')}`);
    return;
  }
  if (children.length === 0) {
    flat.push(line);
    return;
  }
  for (const child of children) {
    if (child.listItems.length > 0) {
      flat.push(`${parent}.${child.key}: ${child.listItems.join(', ')}`);
    } else if (child.grandChildren.length > 0) {
      for (const gc of child.grandChildren) flat.push(gc);
    } else {
      flat.push(`${parent}.${child.key}:`);
    }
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
    const parentMatch = /^([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (!parentMatch || parentMatch[1] === undefined) {
      flat.push(line);
      i += 1;
      continue;
    }
    const parent = parentMatch[1];
    const { children, listItemsAtParent, consumed } = collectChildren(
      frontmatterLines,
      i + 1,
      parent
    );
    emitChildren(flat, parent, line, { children, listItemsAtParent });
    i += consumed + 1;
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
