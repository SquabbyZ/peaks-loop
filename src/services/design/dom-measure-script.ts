/**
 * The single `page.evaluate` the DOM adapter runs. It reads computed styles,
 * walks ancestors for an opaque background, and returns plain data: no remote
 * asset, no script and no DOM write. Exported so a unit test can parse it.
 */
/* eslint-disable no-magic-numbers -- the sample caps are declared bounds. */

const DEFAULT_WEIGHT = 400;
const SAMPLE_TEXT_CAP = 60;
const MAX_TEXT_ELEMENTS = 400;

export const DOM_MEASURE_SCRIPT = `(() => {
  const collapse = (value) => (value || '').replace(/\\s+/g, ' ').trim();
  const round = (value) => Math.round(value * 100) / 100;
  const alphaOf = (value) => {
    if (!value || value === 'transparent') return 0;
    const match = /rgba?\\(([^)]+)\\)/.exec(value);
    if (match === null) return 1;
    const parts = match[1].split(/[, /]+/).filter(Boolean);
    if (parts.length < 4) return 1;
    const alpha = parseFloat(parts[3]);
    return Number.isFinite(alpha) ? alpha : 1;
  };
  const effectiveBackground = (element) => {
    let current = element;
    while (current) {
      const value = getComputedStyle(current).backgroundColor;
      if (value && value !== 'transparent' && alphaOf(value) > 0) return value;
      current = current.parentElement;
    }
    return 'rgb(255, 255, 255)';
  };
  const pathOf = (element) => {
    const parts = [];
    let current = element;
    while (current && current !== document.documentElement && parts.length < 4) {
      const tag = current.tagName.toLowerCase();
      const id = current.getAttribute('id');
      if (id) { parts.unshift(tag + '#' + id); break; }
      const firstClass = (current.getAttribute('class') || '').trim().split(/\\s+/).filter(Boolean)[0];
      let index = 1;
      let sibling = current;
      while ((sibling = sibling.previousElementSibling) !== null) {
        if (sibling.tagName === current.tagName) index += 1;
      }
      parts.unshift(tag + (firstClass ? '.' + firstClass : '') + ':nth-of-type(' + index + ')');
      current = current.parentElement;
    }
    return parts.join(' > ');
  };
  const spacing = new Map();
  const addSpacing = (value) => {
    if (!Number.isFinite(value) || value <= 0) return;
    const key = round(value);
    spacing.set(key, (spacing.get(key) || 0) + 1);
  };
  const sectionTags = new Set(['section','article','main','nav','aside','header','footer','form','table']);
  const sectionRoles = new Set(['main','navigation','region','article','complementary','banner','contentinfo','form','table']);
  const text = [];
  const leftEdges = [];
  let elements = 0;
  for (const element of Array.from(document.querySelectorAll('*'))) {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    if (rect.width <= 0 || rect.height <= 0) continue;
    elements += 1;
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
      addSpacing(parseFloat(style['margin' + side]) || 0);
      addSpacing(parseFloat(style['padding' + side]) || 0);
    }
    addSpacing(parseFloat(style.rowGap) || 0);
    addSpacing(parseFloat(style.columnGap) || 0);
    const tag = element.tagName.toLowerCase();
    const role = element.getAttribute('role');
    if (sectionTags.has(tag) || (role !== null && sectionRoles.has(role))) {
      leftEdges.push(round(rect.left));
    }
    const ownText = collapse(
      Array.from(element.childNodes)
        .filter((node) => node.nodeType === 3)
        .map((node) => node.textContent)
        .join(' ')
    );
    if (ownText.length === 0) continue;
    const fontSize = parseFloat(style.fontSize);
    if (!Number.isFinite(fontSize)) continue;
    const lineHeight = parseFloat(style.lineHeight);
    const fontWeight = parseInt(style.fontWeight, 10);
    text.push({
      selector: pathOf(element),
      text: ownText.slice(0, ${String(SAMPLE_TEXT_CAP)}),
      color: style.color,
      background: effectiveBackground(element),
      fontSize: round(fontSize),
      fontWeight: Number.isFinite(fontWeight) ? fontWeight : ${String(DEFAULT_WEIGHT)},
      lineHeight: Number.isFinite(lineHeight) ? round(lineHeight) : null
    });
  }
  return {
    text: text.slice(0, ${String(MAX_TEXT_ELEMENTS)}),
    spacing: Array.from(spacing.entries()).map(([value, count]) => ({ value, count })),
    leftEdges: leftEdges.length > 0 ? leftEdges : null,
    elements
  };
})()`;
