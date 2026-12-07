/**
 * The text of a JSON or TOML file as the editor and the inspector draw it: in two tones, the structure in
 * the muted colour and the rest in the text colour (colour is for alerts), and where a JSON text stops being
 * strict JSON. Pure, apart from the spans that `codeSpans` returns.
 */
import type { ReactNode } from 'react';

export type CodeLanguage = 'json' | 'toml';
/** A stretch of a line: `quiet`, the muted colour; `header`, the name of a TOML table. */
export type Token = { from: number; to: number; kind: 'quiet' | 'header' };

/** The language a file is drawn in, by its extension. */
export function codeLanguage(name: string): CodeLanguage | undefined {
  const lower = name.toLowerCase();
  return lower.endsWith('.json') ? 'json' : lower.endsWith('.toml') ? 'toml' : undefined;
}

/** The end of a string that starts at `at` (its closing quote included, or the end of the line). */
function stringEnd(line: string, at: number, quote: string, escapes: boolean) {
  let end = at + 1;
  while (end < line.length && line[end] !== quote) end += escapes && line[end] === '\\' ? 2 : 1;
  return Math.min(line.length, end + 1);
}

/** The tokens of one line of JSON: a JSON string never spans lines, so each line is read alone. */
export function jsonLine(line: string): Token[] {
  const tokens: Token[] = [];
  for (let at = 0; at < line.length; ) {
    const char = line[at];
    if (char === '"') {
      const end = stringEnd(line, at, '"', true);
      tokens.push({ from: at, to: at + 1, kind: 'quiet' });
      if (end - 1 > at && line[end - 1] === '"')
        tokens.push({ from: end - 1, to: end, kind: 'quiet' });
      at = end;
    } else {
      if ('{}[],:'.includes(char)) tokens.push({ from: at, to: at + 1, kind: 'quiet' });
      at++;
    }
  }
  return tokens;
}

/** The tokens of each line of a TOML text: comments, table headers, keys and strings (multi-line too). */
export function tomlLines(text: string): Token[][] {
  let open: string | undefined;
  return text.split('\n').map((line) => {
    const tokens: Token[] = [];
    let at = 0;
    if (open) {
      const end = line.indexOf(open);
      if (end < 0) return tokens;
      tokens.push({ from: end, to: end + 3, kind: 'quiet' });
      at = end + 3;
      open = undefined;
    }
    const first = line.slice(at).search(/\S/);
    if (first >= 0 && line[at + first] === '[' && at === 0) {
      // [table] or [[array of tables]], up to an optional comment.
      const start = at + first;
      const double = line.startsWith('[[', start);
      const close = line.indexOf(double ? ']]' : ']', start + 1);
      const end = close < 0 ? line.length : close;
      const width = double ? 2 : 1;
      tokens.push({ from: start, to: start + width, kind: 'quiet' });
      tokens.push({ from: start + width, to: end, kind: 'header' });
      if (close >= 0) tokens.push({ from: close, to: close + width, kind: 'quiet' });
      const comment = line.indexOf('#', close < 0 ? line.length : close + width);
      if (comment >= 0) tokens.push({ from: comment, to: line.length, kind: 'quiet' });
      return tokens;
    }
    while (at < line.length) {
      const char = line[at];
      if (char === '#') {
        tokens.push({ from: at, to: line.length, kind: 'quiet' });
        break;
      }
      if (char === '"' || char === "'") {
        const triple = char.repeat(3);
        if (line.startsWith(triple, at)) {
          const end = line.indexOf(triple, at + 3);
          tokens.push({ from: at, to: at + 3, kind: 'quiet' });
          if (end < 0) {
            open = triple;
            break;
          }
          tokens.push({ from: end, to: end + 3, kind: 'quiet' });
          at = end + 3;
          continue;
        }
        const end = stringEnd(line, at, char, char === '"');
        tokens.push({ from: at, to: at + 1, kind: 'quiet' });
        if (end - 1 > at && line[end - 1] === char)
          tokens.push({ from: end - 1, to: end, kind: 'quiet' });
        at = end;
        continue;
      }
      if ('=[]{},'.includes(char)) tokens.push({ from: at, to: at + 1, kind: 'quiet' });
      at++;
    }
    return tokens;
  });
}

/** Where a text stops being strict JSON: line and column (1-based; the column in UTF-16 units). */
export type JsonError = { line: number; column: number };
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?/y;
class Stop {
  constructor(readonly at: number) {}
}
/**
 * Where `text` stops being strict JSON (RFC 8259, without NaN or Infinity), at the place the server's
 * check (Python's json module) gives; null when it is valid.
 */
export function jsonError(text: string): JsonError | null {
  let at = 0;
  const fail = (where = at): never => {
    throw new Stop(where);
  };
  const space = () => {
    while (at < text.length && ' \t\n\r'.includes(text[at])) at++;
  };
  const string = () => {
    const start = at++;
    for (;;) {
      if (at >= text.length) fail(start);
      const char = text[at];
      if (char === '"') return void at++;
      if (text.charCodeAt(at) < 0x20) fail();
      if (char !== '\\') {
        at++;
        continue;
      }
      const escape = text[at + 1];
      if (escape === 'u') {
        if (!/^[0-9a-fA-F]{4}$/.test(text.slice(at + 2, at + 6))) fail(at + 1);
        at += 6;
      } else if (escape !== undefined && '"\\/bfnrt'.includes(escape)) at += 2;
      else if (escape === undefined) fail(start);
      else fail();
    }
  };
  const value = (): void => {
    space();
    const char = text[at];
    if (char === '{' || char === '[') {
      const close = char === '{' ? '}' : ']';
      at++;
      space();
      if (text[at] === close) return void at++;
      for (;;) {
        if (close === '}') {
          space();
          if (text[at] !== '"') fail();
          string();
          space();
          if (text[at] !== ':') fail();
          at++;
        }
        value();
        space();
        if (text[at] === close) return void at++;
        if (text[at] !== ',') fail();
        const comma = at++;
        space();
        if (text[at] === close) fail(comma);
      }
    }
    if (char === '"') return string();
    for (const word of ['true', 'false', 'null'])
      if (text.startsWith(word, at)) return void (at += word.length);
    NUMBER.lastIndex = at;
    const number = NUMBER.exec(text);
    if (!number) fail();
    at += number![0].length;
  };
  try {
    value();
    space();
    if (at < text.length) fail();
    return null;
  } catch (stop) {
    // A nesting deeper than the stack: the server says the start, too.
    const where = stop instanceof Stop ? stop.at : 0;
    const start = text.lastIndexOf('\n', where - 1) + 1;
    let line = 1;
    for (
      let index = text.indexOf('\n');
      index >= 0 && index < where;
      index = text.indexOf('\n', index + 1)
    )
      line++;
    return { line, column: where - start + 1 };
  }
}

/** The spans of a line: its tokens (in order), and the place where it stops being JSON underlined. */
export function codeSpans(line: string, tokens: Token[], error?: number): ReactNode[] {
  const wrong = error !== undefined ? [error, Math.min(line.length, error + 1)] : undefined;
  const cuts = [
    0,
    line.length,
    ...tokens.flatMap((token) => [token.from, token.to]),
    ...(wrong ?? []),
  ];
  const points = [...new Set(cuts)].filter((cut) => cut <= line.length).sort((a, b) => a - b);
  const parts: ReactNode[] = [];
  let next = 0;
  for (let index = 0; index + 1 < points.length; index++) {
    const [from, to] = [points[index], points[index + 1]];
    while (next < tokens.length && tokens[next].to <= from) next++;
    const token = tokens[next];
    const kind = token && token.from <= from && to <= token.to ? token.kind : undefined;
    const text = line.slice(from, to);
    const styled = kind ? (
      <span key={from} className={`code-${kind}`}>
        {text}
      </span>
    ) : (
      text
    );
    parts.push(
      wrong && from === wrong[0] ? (
        <u key={`e${from}`} className="code-error">
          {styled}
        </u>
      ) : (
        styled
      ),
    );
  }
  // Past the end of the line (a missing value or bracket): a space, underlined.
  if (wrong && wrong[0] >= line.length)
    parts.push(
      <u key="end" className="code-error">
        {' '}
      </u>,
    );
  return parts;
}
