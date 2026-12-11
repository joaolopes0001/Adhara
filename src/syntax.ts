/**
 * Syntax roles for the text of a Markdown or JSON file, a line at a time, for the layer drawn behind the
 * editor's text field and for the inspector's reading view. Pure: no React, no DOM.
 *
 * The parse is Lezer's (Markdown and JSON, and the languages of the fenced blocks), kept between calls so a
 * keystroke reparses only what it touched. Lezer is not enough alone, so this file adds what it lacks: the
 * YAML front matter (read alone as Markdown, it comes out as a setext heading), the `@path` imports, and a
 * small Bash reader. A role is a name, not a colour: the stylesheet decides the colour, and many roles
 * share one.
 *
 * Limits, so that a hostile or merely huge file never freezes or breaks the window:
 * - a text over `MAX_TEXT` (256 KiB, the most the editor opens) gets no spans at all, and the incremental
 *   state is dropped;
 * - while typing, two parses in a row slower than `SLOW_PARSE` ms leave the text without spans until it is
 *   half as long (a paragraph of thousands of links costs Lezer more on each keystroke);
 * - a parse that throws (a nesting deep enough to exhaust the stack) leaves the text without spans the
 *   same way;
 * - a line over `MAX_LINE` (10,000 characters) gets no spans, though the rest of the text still does;
 * - a fenced block over `MAX_NESTED` characters is drawn as a plain block, with the role `block`;
 * - a front matter that does not close within `MAX_FRONT` characters is not one: a horizontal rule far
 *   above another reads as Markdown.
 */
import { parser as javascriptBase } from '@lezer/javascript';
import { parser as jsonParser } from '@lezer/json';
import { parser as markdownParser, GFM } from '@lezer/markdown';
import { parser as pythonParser } from '@lezer/python';
import { parser as yamlParser } from '@lezer/yaml';
import { TreeFragment, type Parser, type Tree } from '@lezer/common';
import {
  highlightTree,
  tagHighlighter,
  tags,
  type Highlighter as LezerStyle,
} from '@lezer/highlight';

export type SyntaxLanguage = 'markdown' | 'json';
/** A stretch of a line, in offsets from the start of the line as `text.split('\n')` gives it. */
export type SyntaxSpan = { from: number; to: number; roles: string };

export const MAX_TEXT = 256 * 1024;
export const SLOW_PARSE = 50;
export const MAX_LINE = 10_000;
const MAX_NESTED = 100_000;
const MAX_FRONT = 64 * 1024;

/**
 * Every role a span can carry, space-separated in `roles` when a stretch has several (a heading with
 * emphasis in it). Markdown: heading, mark (the marking: `#`, `*`, the backtick, `>`, list markers, the
 * fence, the brackets of a link, `---`, the bars of a table), strong, emphasis, strike, code (inline code),
 * block (the body of an indented block or of a fenced block in a language not drawn), link (its text),
 * url (a destination or an autolink), quote, comment (an HTML comment), html, task (`[ ]`, `[x]`), import
 * (`@path`), fence (the language of a block).
 * Inside fenced blocks, the front matter and JSON: key, string, number, literal (true, false, null),
 * keyword, comment, punct, operator, type, function, variable, option (a `--flag` of a shell command).
 */
export const SYNTAX_ROLES = [
  'heading',
  'mark',
  'strong',
  'emphasis',
  'strike',
  'code',
  'block',
  'link',
  'url',
  'quote',
  'comment',
  'html',
  'task',
  'import',
  'fence',
  'key',
  'string',
  'number',
  'literal',
  'keyword',
  'punct',
  'operator',
  'type',
  'function',
  'variable',
  'option',
] as const;

/** The language a file is drawn in by its name; a TOML file is not here, `tomlLines` still draws it. */
export function syntaxLanguage(name: string): SyntaxLanguage | undefined {
  const lower = name.toLowerCase();
  if (/\.(?:md|mdc|markdown)$/.test(lower)) return 'markdown';
  return lower.endsWith('.json') ? 'json' : undefined;
}

type Range = { from: number; to: number; roles: string };

// --- Lezer tags to roles ------------------------------------------------------------------------------

const t = tags;
const common: { tag: Parameters<typeof tagHighlighter>[0][number]['tag']; class: string }[] = [
  { tag: t.function(t.variableName), class: 'function' },
  { tag: t.function(t.definition(t.variableName)), class: 'function' },
  { tag: t.function(t.propertyName), class: 'function' },
  { tag: t.keyword, class: 'keyword' },
  { tag: t.modifier, class: 'keyword' },
  { tag: t.self, class: 'keyword' },
  { tag: t.atom, class: 'literal' },
  { tag: t.bool, class: 'literal' },
  { tag: t.null, class: 'literal' },
  { tag: t.number, class: 'number' },
  { tag: t.string, class: 'string' },
  { tag: t.comment, class: 'comment' },
  { tag: t.punctuation, class: 'punct' },
  { tag: t.operator, class: 'operator' },
  { tag: t.typeName, class: 'type' },
  { tag: t.className, class: 'type' },
  { tag: t.namespace, class: 'type' },
  { tag: t.variableName, class: 'variable' },
];
/** JSON: a property name is a key. */
const jsonStyle = tagHighlighter([...common, { tag: t.propertyName, class: 'key' }]);
/** Code in a fence: a name after a dot is a variable, and only where the key is defined is it a key. */
const codeStyle = tagHighlighter([
  ...common,
  { tag: t.definition(t.propertyName), class: 'key' },
  { tag: t.propertyName, class: 'variable' },
]);

function highlightRanges(tree: Tree, style: LezerStyle, offset: number): Range[] {
  const out: Range[] = [];
  highlightTree(tree, style, (from, to, roles) =>
    out.push({ from: from + offset, to: to + offset, roles }),
  );
  return out;
}

// --- Fenced blocks ------------------------------------------------------------------------------------

const jsDialects: Record<string, string> = {
  js: '',
  javascript: '',
  jsx: 'jsx',
  ts: 'ts',
  typescript: 'ts',
  tsx: 'jsx ts',
};
const jsParsers = new Map<string, Parser>();
function javascriptParser(name: string): Parser {
  let parser = jsParsers.get(name);
  if (!parser) {
    const dialect = jsDialects[name];
    parser = dialect ? javascriptBase.configure({ dialect }) : javascriptBase;
    jsParsers.set(name, parser);
  }
  return parser;
}

/** The roles of the text of a block in a language, by the name after the fence; undefined for an unknown one. */
function nestedRanges(language: string, text: string): Range[] | undefined {
  switch (language) {
    case 'json':
      return highlightRanges(jsonParser.parse(text), jsonStyle, 0);
    case 'js':
    case 'javascript':
    case 'jsx':
    case 'ts':
    case 'typescript':
    case 'tsx':
      return highlightRanges(javascriptParser(language).parse(text), codeStyle, 0);
    case 'py':
    case 'python':
      return highlightRanges(pythonParser.parse(text), codeStyle, 0);
    case 'yaml':
    case 'yml':
      return yamlRanges(text, 0);
    case 'bash':
    case 'sh':
    case 'shell':
    case 'zsh':
      return bashRanges(text, false);
    case 'console':
      return bashRanges(text, true);
    default:
      return undefined;
  }
}

const NESTED_CACHE_LIMIT = 64;
const nestedCache = new Map<string, Range[] | null>();
/** `nestedRanges` remembered by block text, so a keystroke outside a block does not reparse it. */
function nestedCached(language: string, text: string): Range[] | undefined {
  if (text.length > MAX_NESTED) return undefined;
  const key = `${language}\n${text}`;
  let found = nestedCache.get(key);
  if (found === undefined) {
    found = nestedRanges(language, text) ?? null;
    if (nestedCache.size >= NESTED_CACHE_LIMIT)
      nestedCache.delete(nestedCache.keys().next().value!);
    nestedCache.set(key, found);
  }
  return found ?? undefined;
}

// --- YAML (the front matter and ```yaml blocks) -------------------------------------------------------

const YAML_NUMBER =
  /^[-+]?(?:\d[\d_]*(?:\.\d*)?(?:e[-+]?\d+)?|\.\d+|0x[0-9a-f]+|0o[0-7]+|\.inf)$|^\.nan$/i;
const YAML_LITERAL = /^(?:true|false|null|~)$/i;
const YAML_PUNCT = new Set([':', ',', '-', '?', '[', ']', '{', '}']);

function yamlRanges(text: string, offset: number): Range[] {
  const tree = yamlParser.parse(text);
  const out: Range[] = [];
  let key: [number, number] = [0, -1];
  tree.iterate({
    enter(node) {
      const role = (roles: string): void => {
        out.push({ from: node.from + offset, to: node.to + offset, roles });
      };
      switch (node.name) {
        case 'Key':
          key = [node.from, node.to];
          return;
        case 'Literal':
        case 'QuotedLiteral': {
          if (node.from >= key[0] && node.to <= key[1]) role('key');
          else if (node.name === 'QuotedLiteral') role('string');
          else {
            const value = text.slice(node.from, node.to).trim();
            role(
              YAML_NUMBER.test(value) ? 'number' : YAML_LITERAL.test(value) ? 'literal' : 'string',
            );
          }
          return;
        }
        case 'Comment':
          return role('comment');
        case 'Anchor':
        case 'Alias':
          return role('variable');
        case 'Tag':
          return role('type');
        case 'BlockLiteralHeader':
          return role('punct');
        case 'BlockLiteralContent':
          return role('string');
        case 'DirectiveName':
          return role('keyword');
        case 'DirectiveEnd':
        case 'DocEnd':
          return role('mark');
        default:
          if (YAML_PUNCT.has(node.name)) role('punct');
      }
    },
  });
  return out;
}

// --- Bash (a small reader: no heredocs, no expansions beyond a variable) ------------------------------

const BASH_VARIABLE = /\$(?:\{[^}\n]*\}|[A-Za-z_][A-Za-z0-9_]*|[0-9@#?$!*-])/y;
const BASH_ASSIGNMENT = /[A-Za-z_][A-Za-z0-9_]*=/y;
const BASH_WORD_END = /[\s|&;()<>"'$`#\\]/;

function bashRanges(text: string, prompts: boolean): Range[] {
  const out: Range[] = [];
  const push = (from: number, to: number, roles: string) => {
    if (to > from) out.push({ from, to, roles });
  };
  const length = text.length;
  let at = 0;
  // Whether the next word is a command, and whether it follows a `NAME=` that gives it no role.
  let command = true;
  let afterAssignment = false;
  let continued = false;
  // In a console block, only the lines that start with a prompt are commands.
  let live = !prompts;
  let lineStart = true;
  while (at < length) {
    const char = text[at];
    if (lineStart) {
      lineStart = false;
      if (prompts) {
        const match = /^[ \t]*(\$)[ \t]/.exec(
          text.slice(at, text.indexOf('\n', at) < 0 ? length : text.indexOf('\n', at)),
        );
        live = !!match;
        if (match) {
          const prompt = at + match[0].indexOf('$');
          push(prompt, prompt + 1, 'punct');
          at += match[0].length;
          command = true;
          continue;
        }
      }
      if (!continued) command = true;
      continued = false;
    }
    if (char === '\n') {
      at++;
      lineStart = true;
      afterAssignment = false;
      continue;
    }
    if (char === ' ' || char === '\t' || char === '\r') {
      at++;
      continue;
    }
    if (!live) {
      const end = text.indexOf('\n', at);
      at = end < 0 ? length : end;
      continue;
    }
    if (char === '#' && (at === 0 || /[\s;(]/.test(text[at - 1]))) {
      const end = text.indexOf('\n', at);
      const stop = end < 0 ? length : end;
      push(at, text[stop - 1] === '\r' ? stop - 1 : stop, 'comment');
      at = stop;
      continue;
    }
    if (char === "'") {
      const close = text.indexOf("'", at + 1);
      const stop = close < 0 ? length : close + 1;
      push(at, stop, 'string');
      at = stop;
      command = afterAssignment;
      afterAssignment = false;
      continue;
    }
    if (char === '"') {
      let end = at + 1;
      let from = at;
      while (end < length && text[end] !== '"') {
        if (text[end] === '\\') end++;
        else if (text[end] === '$') {
          BASH_VARIABLE.lastIndex = end;
          const variable = BASH_VARIABLE.exec(text);
          if (variable) {
            push(from, end, 'string');
            push(end, end + variable[0].length, 'variable');
            end += variable[0].length - 1;
            from = end + 1;
          }
        }
        end++;
      }
      const stop = Math.min(length, end + 1);
      push(from, stop, 'string');
      at = stop;
      command = afterAssignment;
      afterAssignment = false;
      continue;
    }
    if (char === '$') {
      BASH_VARIABLE.lastIndex = at;
      const variable = BASH_VARIABLE.exec(text);
      if (variable) {
        push(at, at + variable[0].length, 'variable');
        at += variable[0].length;
        command = false;
      } else if (text[at + 1] === '(') {
        push(at, at + 2, 'punct');
        at += 2;
        command = true;
      } else at++;
      continue;
    }
    if (char === '\\') {
      if (text[at + 1] === '\n' || (text[at + 1] === '\r' && text[at + 2] === '\n'))
        continued = true;
      at += 2;
      continue;
    }
    if ('|&;'.includes(char)) {
      let end = at + 1;
      if ((char === '|' || char === '&') && text[end] === char) end++;
      push(at, end, 'operator');
      at = end;
      command = true;
      continue;
    }
    if (char === '<' || char === '>') {
      let end = at + 1;
      while (text[end] === char) end++;
      push(at, end, 'operator');
      at = end;
      continue;
    }
    if (char === '(' || char === ')' || char === '`') {
      push(at, at + 1, 'punct');
      at++;
      command = char !== ')';
      continue;
    }
    // A word.
    let end = at;
    while (end < length && !BASH_WORD_END.test(text[end])) end++;
    if (end === at) {
      at++;
      continue;
    }
    if (command && !afterAssignment) {
      BASH_ASSIGNMENT.lastIndex = at;
      const assignment = BASH_ASSIGNMENT.exec(text);
      if (assignment) {
        push(at, at + assignment[0].length - 1, 'variable');
        at += assignment[0].length;
        afterAssignment = true;
        continue;
      }
    }
    const word = text.slice(at, end);
    if (afterAssignment) afterAssignment = false;
    else if (command) {
      push(at, end, 'function');
      command = false;
    } else if (word.startsWith('-') && word.length > 1) push(at, end, 'option');
    else if (/^\d+$/.test(word)) push(at, end, 'number');
    at = end;
  }
  return out;
}

// --- Markdown -----------------------------------------------------------------------------------------

const markdown = markdownParser.configure([GFM]);

/** The roles a node adds to what its ancestors give (so a heading with emphasis in it carries both). */
const NODE_ROLES: Record<string, string> = {
  ATXHeading1: 'heading',
  ATXHeading2: 'heading',
  ATXHeading3: 'heading',
  ATXHeading4: 'heading',
  ATXHeading5: 'heading',
  ATXHeading6: 'heading',
  SetextHeading1: 'heading',
  SetextHeading2: 'heading',
  StrongEmphasis: 'strong',
  Emphasis: 'emphasis',
  Strikethrough: 'strike',
  InlineCode: 'code',
  CodeBlock: 'block',
  Link: 'link',
  Image: 'link',
  LinkLabel: 'link',
  URL: 'url',
  Blockquote: 'quote',
  Comment: 'comment',
  CommentBlock: 'comment',
  HTMLBlock: 'html',
  HTMLTag: 'html',
  ProcessingInstruction: 'html',
  ProcessingInstructionBlock: 'html',
  TaskMarker: 'task',
  CodeInfo: 'fence',
  HeaderMark: 'mark',
  EmphasisMark: 'mark',
  StrikethroughMark: 'mark',
  CodeMark: 'mark',
  QuoteMark: 'mark',
  ListMark: 'mark',
  LinkMark: 'mark',
  HorizontalRule: 'mark',
  TableDelimiter: 'mark',
  Escape: 'mark',
};
/** The nodes where an `@path` is not an import: code, comments, HTML and destinations. */
const NO_IMPORT = new Set([
  'InlineCode',
  'FencedCode',
  'CodeBlock',
  'Comment',
  'CommentBlock',
  'HTMLBlock',
  'HTMLTag',
  'ProcessingInstruction',
  'ProcessingInstructionBlock',
  'URL',
  'Autolink',
  'LinkReference',
]);
/** Marks and destinations sit inside a link without being its text. */
const NOT_LINK_TEXT = new Set(['LinkMark', 'URL']);

/** The front matter: its end (the end of the closing line) and the YAML between the two delimiters. */
type Front = {
  end: number;
  opening: [number, number];
  body: [number, number];
  closing: [number, number];
};

/** A line that is only `---` (or `...` when it closes), with trailing blanks and a carriage return allowed. */
function delimiter(text: string, from: number, closing: boolean) {
  const match = /^(---|\.\.\.)[ \t]*\r?$/.exec(
    text.slice(from, text.indexOf('\n', from) < 0 ? text.length : text.indexOf('\n', from)),
  );
  return match && (match[1] === '---' || closing) ? match[1].length : 0;
}

function frontMatter(text: string, start: number): Front | undefined {
  const open = delimiter(text, start, false);
  if (!open) return undefined;
  const limit = Math.min(text.length, start + MAX_FRONT);
  let line = text.indexOf('\n', start) + 1;
  if (line === 0) return undefined;
  const bodyStart = line;
  while (line > 0 && line < limit) {
    const close = delimiter(text, line, true);
    if (close) {
      const next = text.indexOf('\n', line);
      return {
        end: next < 0 ? text.length : next + 1,
        opening: [start, start + open],
        body: [bodyStart, line],
        closing: [line, line + close],
      };
    }
    line = text.indexOf('\n', line) + 1;
  }
  return undefined;
}

/** The text with the front matter and a byte order mark blanked, so the Markdown parse sees none of them. */
function maskFront(text: string, end: number): string {
  if (end === 0) return text;
  return text.slice(0, end).replace(/[^\n\r]/g, ' ') + text.slice(end);
}

const IMPORT = /(^|[ \t])@([^\s]+)/gm;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}"'>]+$/;

/** The `@path` imports of a text, outside the nodes where they do not count (`excluded`, in order). */
function importRanges(text: string, excluded: [number, number][]): Range[] {
  const out: Range[] = [];
  if (!text.includes('@')) return out;
  let index = 0;
  for (const match of text.matchAll(IMPORT)) {
    const at = match.index! + match[1].length;
    const path = match[2].replace(TRAILING_PUNCTUATION, '');
    if (!/[/.]/.test(path)) continue;
    // Binary search for the last excluded range that starts at or before `at`.
    let low = 0;
    let high = excluded.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (excluded[mid][0] <= at) low = mid + 1;
      else high = mid - 1;
    }
    index = high;
    if (index >= 0 && excluded[index][1] > at) continue;
    out.push({ from: at, to: at + 1 + path.length, roles: 'import' });
  }
  return out;
}

/** The Markdown tree as ranges with roles; `excluded` collects where an `@path` does not count. */
function markdownRanges(tree: Tree, text: string, excluded: [number, number][]): Range[] {
  const out: Range[] = [];
  const emit = (from: number, to: number, roles: string) => {
    if (to > from && roles) out.push({ from, to, roles });
  };
  type Frame = { to: number; roles: string; pos: number };
  const root: Frame = { to: text.length, roles: '', pos: 0 };
  const stack: Frame[] = [root];
  let nestedEnd = -1;
  const width = (piece: { from: number; to: number }) => piece.to - piece.from;
  tree.iterate({
    enter(node) {
      const parent = stack[stack.length - 1];
      emit(parent.pos, node.from, parent.roles);
      parent.pos = node.from;
      const name = node.name;
      if (NO_IMPORT.has(name) && !(excluded.length && excluded[excluded.length - 1][1] > node.from))
        excluded.push([node.from, node.to]);
      let roles = parent.roles;
      const own = NODE_ROLES[name];
      if (own) {
        if (NOT_LINK_TEXT.has(name)) roles = roles.replace(/(^| )link(?= |$)/, '');
        roles = roles ? `${roles} ${own}` : own;
      }
      if (name === 'FencedCode') {
        // The language comes from the first word of the info string; `{` or `,` end it (```json {1,3}).
        const info = node.node.getChild('CodeInfo');
        const pieces = node.node.getChildren('CodeText');
        const language = info
          ? text
              .slice(info.from, info.to)
              .trim()
              .toLowerCase()
              .split(/[\s{,]/)[0]
          : '';
        if (pieces.length && language) {
          // The block's text, with a newline for each line between pieces so that blank lines count.
          let block = '';
          const starts: number[] = [];
          let last = pieces[0].from;
          for (const piece of pieces) {
            for (
              let at = text.indexOf('\n', last);
              at >= 0 && at < piece.from;
              at = text.indexOf('\n', at + 1)
            )
              block += '\n';
            starts.push(block.length);
            block += text.slice(piece.from, piece.to);
            last = piece.to;
          }
          const found = nestedCached(language, block);
          if (found) {
            nestedEnd = node.to;
            const prefix = roles ? `${roles} ` : '';
            let first = 0;
            for (const range of found) {
              while (first > 0 && starts[first] > range.from) first--;
              while (first < pieces.length && starts[first] + width(pieces[first]) <= range.from)
                first++;
              for (let index = first; index < pieces.length && starts[index] < range.to; index++) {
                const from = Math.max(range.from, starts[index]);
                const to = Math.min(range.to, starts[index] + width(pieces[index]));
                const base = pieces[index].from - starts[index];
                emit(from + base, to + base, prefix + range.roles);
              }
            }
          }
        }
      } else if (name === 'CodeText')
        roles = node.from < nestedEnd ? '' : parent.roles ? `${parent.roles} block` : 'block';
      stack.push({ to: node.to, roles, pos: node.from });
    },
    leave(node) {
      const frame = stack.pop()!;
      emit(frame.pos, frame.to, frame.roles);
      stack[stack.length - 1].pos = node.to;
    },
  });
  return out;
}

// --- From ranges to lines -----------------------------------------------------------------------------

/** `extra` laid over `base`: where they meet, the roles of both. Both sorted and without overlaps inside. */
function overlay(base: Range[], extra: Range[]): Range[] {
  if (!extra.length) return base;
  const out: Range[] = [];
  let index = 0;
  const pending = base.slice();
  for (const add of extra) {
    while (index < pending.length && pending[index].to <= add.from) out.push(pending[index++]);
    let at = add.from;
    while (index < pending.length && pending[index].from < add.to) {
      const under = pending[index];
      if (under.from > at) out.push({ from: at, to: under.from, roles: add.roles });
      if (under.from < add.from) out.push({ from: under.from, to: add.from, roles: under.roles });
      const from = Math.max(under.from, add.from);
      const to = Math.min(under.to, add.to);
      out.push({ from, to, roles: `${under.roles} ${add.roles}` });
      at = to;
      if (under.to > add.to) {
        pending[index] = { from: add.to, to: under.to, roles: under.roles };
        break;
      }
      index++;
    }
    if (at < add.to) out.push({ from: at, to: add.to, roles: add.roles });
  }
  while (index < pending.length) out.push(pending[index++]);
  return out;
}

/** The spans of each line of `text`, from ranges sorted by position that do not overlap. */
function toLines(text: string, ranges: Range[]): SyntaxSpan[][] {
  const starts = [0];
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  const lines: SyntaxSpan[][] = Array.from({ length: starts.length }, () => []);
  let line = 0;
  for (const range of ranges) {
    let from = range.from;
    if (from >= text.length) continue;
    if (line > 0 && starts[line] > from) line = 0;
    for (;;) {
      while (line + 1 < starts.length && starts[line + 1] <= from) line++;
      const lineEnd = line + 1 < starts.length ? starts[line + 1] - 1 : text.length;
      // The carriage return of a CRLF line ending stays out of every span.
      const contentEnd =
        text[lineEnd - 1] === '\r' && lineEnd > starts[line] ? lineEnd - 1 : lineEnd;
      const end = Math.min(range.to, contentEnd);
      if (end > from && lineEnd - starts[line] <= MAX_LINE)
        lines[line].push({ from: from - starts[line], to: end - starts[line], roles: range.roles });
      if (range.to <= lineEnd + 1 || line + 1 >= starts.length) break;
      from = lineEnd + 1;
    }
  }
  return lines;
}

function emptyLines(text: string): SyntaxSpan[][] {
  const lines: SyntaxSpan[][] = [];
  let count = 1;
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) count++;
  for (let index = 0; index < count; index++) lines.push([]);
  return lines;
}

// --- The incremental highlighter ----------------------------------------------------------------------

/**
 * Keeps the parse of the last text, and on each call gives the spans of every line of the new one. The
 * common prefix and suffix of the two texts say what changed, and Lezer reuses the rest of the tree. The
 * result is always the one a new `Highlighter` gives for the same text.
 */
export class Highlighter {
  private previous = '';
  private fragments: readonly TreeFragment[] = [];
  /** How many parses in a row took longer than `SLOW_PARSE`. */
  private slow = 0;
  /** A text this long or longer gets no spans: half the length at which the parse was slow or threw. */
  private plainFrom = Infinity;

  constructor(readonly language: SyntaxLanguage) {}

  lines(text: string): SyntaxSpan[][] {
    if (text.length > MAX_TEXT || text.length >= this.plainFrom) {
      this.reset();
      return emptyLines(text);
    }
    try {
      const start = performance.now();
      const lines = this.language === 'json' ? this.json(text) : this.markdown(text);
      this.slow = performance.now() - start > SLOW_PARSE ? this.slow + 1 : 0;
      if (this.slow >= 2) this.giveUp(text);
      return lines;
    } catch {
      this.giveUp(text);
      return emptyLines(text);
    }
  }

  private giveUp(text: string) {
    this.plainFrom = text.length / 2;
    this.slow = 0;
    this.reset();
  }

  private reset() {
    this.previous = '';
    this.fragments = [];
  }

  /** Parse `text` reusing the tree of the last call where the two texts agree. */
  private parse(parser: Parser, text: string): Tree {
    const before = this.previous;
    let fragments: readonly TreeFragment[] = [];
    if (before && this.fragments.length) {
      const limit = Math.min(before.length, text.length);
      let head = 0;
      while (head < limit && before.charCodeAt(head) === text.charCodeAt(head)) head++;
      let tail = 0;
      while (
        tail < limit - head &&
        before.charCodeAt(before.length - 1 - tail) === text.charCodeAt(text.length - 1 - tail)
      )
        tail++;
      // A change at the very start is parsed whole: the Markdown parser, given the fragment that follows
      // it, can keep the old block of the first line (an indented code block whose indent was deleted).
      if (head > 0)
        fragments = TreeFragment.applyChanges(this.fragments, [
          { fromA: head, toA: before.length - tail, fromB: head, toB: text.length - tail },
        ]);
    }
    const tree = parser.parse(text, fragments);
    this.fragments = TreeFragment.addTree(tree, fragments);
    this.previous = text;
    return tree;
  }

  private json(text: string): SyntaxSpan[][] {
    const tree = this.parse(jsonParser, text);
    return toLines(text, highlightRanges(tree, jsonStyle, 0));
  }

  private markdown(text: string): SyntaxSpan[][] {
    const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
    const front = frontMatter(text, start);
    const masked = maskFront(text, front ? front.end : start);
    const tree = this.parse(markdown, masked);
    const excluded: [number, number][] = front ? [[0, front.end]] : [];
    let ranges = markdownRanges(tree, masked, excluded);
    if (front) {
      const [open, close] = [front.opening, front.closing];
      const head: Range[] = [{ from: open[0], to: open[1], roles: 'mark' }];
      head.push(...yamlRanges(text.slice(front.body[0], front.body[1]), front.body[0]));
      head.push({ from: close[0], to: close[1], roles: 'mark' });
      ranges = [...head, ...ranges];
    }
    // The ranges come out in the order of the tree, which is the order of the text, except where a block's
    // nested ranges were laid down at its start: one sort puts them right.
    ranges.sort((a, b) => a.from - b.from || a.to - b.to);
    return toLines(text, overlay(ranges, importRanges(masked, excluded)));
  }
}
