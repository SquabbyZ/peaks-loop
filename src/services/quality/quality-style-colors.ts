/**
 * The CSS Color Level 4 named-color set and the literal color-form detectors.
 *
 * Kept in its own module so the rules file stays small. A named color is only a
 * hit when it is a standalone word: token names, URL/string contents and
 * url-bearing functions are scrubbed first. A color function is compliant only
 * when every argument is a token reference or a keyword (color space, `in`,
 * `from`), so `rgb(var(--r) var(--g) var(--b))` passes and `rgb(255 0 0)`
 * fails.
 */

const NAMED_COLOR_NAMES = `
aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet
brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan
darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen
darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey
darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite
forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew
hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue
lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon
lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen
linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen
mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream
mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod
palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple
rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna
silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato
turquoise violet wheat white whitesmoke yellow yellowgreen
`;

const NAMED_COLORS = new Set(NAMED_COLOR_NAMES.trim().split(/\s+/));

const NAMED_COLOR_WORD = /[a-z]+/g;
const URL_FUNCTION = /\burl\([^)]*\)/gi;
const IMAGE_FUNCTION = /(?:-webkit-)?image-set\([^)]*\)|\bimage\([^)]*\)/gi;
const QUOTED_STRING = /"[^"]*"|'[^']*'/g;
const TOKEN_NAME = /--[\w-]+/g;
const HEX_COLOR = /#[0-9a-f]{3,8}\b/i;
const COLOR_FUNCTION =
  /\b(?:color-mix|device-cmyk|rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\s*\(/gi;
const COLOR_SPACE =
  /\b(?:srgb(?:-linear)?|display-p3|a98-rgb|prophoto-rgb|rec2020|xyz(?:-d50|-d65)?)\b/gi;

function scrub(value: string): string {
  return value
    .replace(URL_FUNCTION, 'url()')
    .replace(IMAGE_FUNCTION, 'image()')
    .replace(QUOTED_STRING, '""')
    .replace(TOKEN_NAME, '--token');
}

/** True when the value contains a named color used as a word. */
export function containsNamedColor(value: string): boolean {
  const words = scrub(value).toLowerCase().match(NAMED_COLOR_WORD) ?? [];
  return words.some((word) => NAMED_COLORS.has(word));
}

/** The argument text of the function whose `(` is at `open`, or null when unclosed. */
function argumentAt(value: string, open: number): string | null {
  let depth = 0;
  for (let index = open; index < value.length; index += 1) {
    const char = value.charAt(index);
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return value.slice(open + 1, index);
    }
  }
  return null;
}

function colorArgumentsHaveLiteral(args: string): boolean {
  const withoutSpaceNames = args.replace(COLOR_SPACE, ' ');
  return (
    HEX_COLOR.test(withoutSpaceNames) ||
    /\d/.test(withoutSpaceNames) ||
    containsNamedColor(withoutSpaceNames)
  );
}

function colorFunctionHasLiteral(value: string): boolean {
  COLOR_FUNCTION.lastIndex = 0;
  for (let match = COLOR_FUNCTION.exec(value); match !== null; match = COLOR_FUNCTION.exec(value)) {
    const open = match.index + match[0].length - 1;
    const args = argumentAt(value, open);
    if (args === null || colorArgumentsHaveLiteral(args)) return true;
  }
  return false;
}

/**
 * True when the value carries a hardcoded color: a hex literal, a named color,
 * or a color function with any literal/non-token argument. A color function
 * whose every component is a token reference is compliant.
 */
export function colorLiteralHit(value: string): boolean {
  const text = scrub(value);
  if (HEX_COLOR.test(text) || containsNamedColor(text)) return true;
  return colorFunctionHasLiteral(text);
}
