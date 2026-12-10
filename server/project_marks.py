"""Project marks: the `expected` list of the agent-architecture.json at an opened root.

A mark says that the findings of one class are expected in that project: a code, the files (`in`, a scope
pattern) and, optionally, the target as written (`to`). The reader keeps every finding; one that a mark
matches carries `expected` (the scanner applies the marks, server/scanner.py). Format and rules:
docs/reading-model.md, section "Project marks". Unlike the personal marks of the app (server/expected.py), a
project mark has no id and no ordinal: it holds for every finding of its class, so it cannot migrate from one
of two identical references to the other.
"""
from __future__ import annotations

import json
import re
import unicodedata
from bisect import bisect_right

try:
    from .scope import BIDI, _pattern, pattern_regex
    from .texts import of, say
except ImportError:
    from scope import BIDI, _pattern, pattern_regex
    from texts import of, say

KEY = 'expected'
# The classes whose false positives a mark can describe. A resolution by name keeps no `resolvedTo` in its
# identity, so a mark would follow it to another file without a trace; and the findings about the reading
# itself (limits, the manifest, the marks) must never be silenced.
CODES = ('broken', 'unresolved-name', 'ambiguous', 'unreachable')
FIELDS = ('code', 'in', 'to', 'reason')
MAX_MARKS = 200
MAX_REASON = 500
MAX_TARGET = 4096
# Comparisons of the files taken by earlier marks against the marks that took nothing, in one scan: each is a
# whole-path match, and 200 hostile marks against 20,000 taken files would hold a scan for minutes.
SHADOW_BUDGET = 20_000
WHITESPACE = json.decoder.WHITESPACE


def normal(text):
    """CR LF, a lone CR and a pasted tab are ordinary text: a line break and a space."""
    return text.replace('\r\n', '\n').replace('\r', '\n').replace('\t', ' ').strip()


def hidden(text, breaks=True):
    """Whether a text carries a control character (other than a line break, when `breaks`) or a bidi mark."""
    return any(ord(char) in BIDI or unicodedata.category(char) == 'Cc' and not (breaks and char == '\n') for char in text)


def _text(value, field):
    """`value` when UTF-8 can encode it: a lone surrogate (a JSON escape such as \\udcff) would stop whatever
    hashes or writes the mark, the identity of its findings and the state of the app included."""
    if any('\ud800' <= char <= '\udfff' for char in value):
        raise ValueError(say('{field}: a text with a character that is not valid UTF-8 (a JSON escape such as \\udcff) is not accepted.', field=field))
    return value


def locate(text):
    """(spans, items) of the top-level `expected` key of a JSON object text: the character span (start, end) of
    each of its values (a repeated key included) and the start of each item of the last one, the value a JSON
    reader keeps. ((), []) for a text that is not a valid JSON object."""
    decoder = json.JSONDecoder()

    def skip(cursor):
        return WHITESPACE.match(text, cursor).end()
    try:
        json.loads(text)
        cursor = skip(0)
        if text[cursor] != '{':
            return (), []
        cursor = skip(cursor + 1)
        spans, items = [], []
        while text[cursor] != '}':
            key, cursor = decoder.raw_decode(text, cursor)
            cursor = skip(skip(cursor) + 1)  # the colon
            start = cursor
            if key == KEY and text[cursor] == '[':
                items, cursor = [], skip(cursor + 1)
                while text[cursor] != ']':
                    items.append(cursor)
                    cursor = skip(decoder.raw_decode(text, cursor)[1])
                    if text[cursor] == ',':
                        cursor = skip(cursor + 1)
                end = cursor + 1
            else:
                end = decoder.raw_decode(text, cursor)[1]
                if key == KEY:
                    items = []
            if key == KEY:
                spans.append((start, end))
            cursor = skip(end)
            if text[cursor] == ',':
                cursor = skip(cursor + 1)
        return tuple(spans), items
    except (ValueError, IndexError, RecursionError):
        return (), []


def _item(item):
    """The valid fields of one mark, or ValueError with what is wrong (bounded: inspected text is echoed only
    as the short sample the scope validation echoes)."""
    if not isinstance(item, dict):
        raise ValueError(say('a mark must be a JSON object.'))
    unknown = sorted(str(key) for key in item if key not in FIELDS)
    if unknown:
        sample = ', '.join(repr(key[:60]) + ('…' if len(key) > 60 else '') for key in unknown[:5])
        raise ValueError(say('unknown field {sample}; a mark has code, in, to and reason.', sample=sample))
    code = item.get('code')
    if not isinstance(code, str) or code not in CODES:
        raise ValueError(say('code must be one of {codes}.', codes=', '.join(CODES)))
    if 'in' not in item:
        raise ValueError(say('in is required: the path or the pattern of the files.'))
    # The files and the target reach the row of an expected-unused on screen: the rule of the reason, without its
    # line breaks.
    if isinstance(item['in'], str) and hidden(item['in'], breaks=False):
        raise ValueError(say('{field} cannot have control characters or text direction marks.', field='in'))
    mark = {'code': code, 'in': _pattern(item['in'], 'in')}
    if 'to' in item:
        if code == 'unreachable':
            raise ValueError(say('to does not apply to unreachable, which has no target.'))
        if not isinstance(item['to'], str) or not 1 <= len(item['to']) <= MAX_TARGET:
            raise ValueError(say('to must be a text of 1 to {max} characters.', max=MAX_TARGET))
        if hidden(_text(item['to'], 'to'), breaks=False):
            raise ValueError(say('{field} cannot have control characters or text direction marks.', field='to'))
        mark['to'] = item['to']
    reason = normal(item['reason']) if isinstance(item.get('reason'), str) else ''
    if not 1 <= len(reason) <= MAX_REASON:
        raise ValueError(say('reason is required: a text of 1 to {max} characters.', max=MAX_REASON))
    if hidden(_text(reason, 'reason')):
        raise ValueError(say('The reason cannot have control characters or text direction marks; only line breaks are accepted.'))
    mark['reason'] = reason
    return mark


def read(text, value):
    """(marks, problems) of the value of `expected` in the manifest `text`.

    `marks`: the valid items in declared order, {mark (index in the list), code, in, to?, reason, line};
    `problems`: (line, message) of each invalid item, ignored alone, or a single one for a value that is not a
    list or has more than MAX_MARKS items, which is ignored whole.
    """
    spans, starts = locate(text)
    newlines = [match.start() for match in re.finditer('\n', text)]

    def line(offset):
        return bisect_right(newlines, offset) + 1
    whole = line(spans[-1][0]) if spans else None
    if not isinstance(value, list):
        return [], [(whole, say('The expected list must be a list of marks; it was ignored.'))]
    if len(value) > MAX_MARKS:
        return [], [(whole, say('The expected list takes at most {max} marks; it has {count} and was ignored whole.', max=MAX_MARKS, count=len(value)))]
    marks, problems = [], []
    for index, item in enumerate(value):
        where = line(starts[index]) if index < len(starts) else whole
        try:
            marks.append({'mark': index, **_item(item), 'line': where})
        except ValueError as exc:
            problems.append((where, say('Invalid expected mark {index}, ignored: {reason}', index=index, reason=of(exc))))
    return marks, problems


def label(mark):
    """`code in [to]`: what a mark covers, in one line (the discriminator of its `expected-unused`)."""
    return ' '.join([mark['code'], mark['in']] + ([mark['to']] if 'to' in mark else []))


class Marks:
    """The valid marks of one root, matched in declared order: the first that matches takes the finding.

    The `in` patterns of each (code, to) are one alternation, so matching a finding costs at most two regex
    calls even with MAX_MARKS marks; Python alternation keeps the declared order.
    """

    def __init__(self, marks):
        self.marks = marks
        self.matched = [0] * len(marks)
        # (code, to) -> {file: the mark that took a finding of it}, with to None for every target: where a mark
        # that took nothing would have matched, had an earlier one not taken the finding first.
        self.taken = {}
        groups = {}
        for position, mark in enumerate(marks):
            groups.setdefault((mark['code'], mark.get('to')), []).append(position)
        self.groups = {key: re.compile('|'.join(f'(?P<m{position}>{pattern_regex(marks[position]["in"])})' for position in positions))
                       for key, positions in groups.items()}

    def match(self, code, relative, target):
        """The mark that takes a finding of `code` in the file `relative` (to the root) with `target`, or None."""
        found = None
        for key in {(code, None), (code, target)}:
            group = self.groups.get(key)
            hit = group.fullmatch('/' + relative) if group is not None else None
            if hit:
                position = int(hit.lastgroup[1:])
                found = position if found is None else min(found, position)
        if found is None:
            return None
        self.matched[found] += 1
        for key in {(code, None), (code, target)}:
            self.taken.setdefault(key, {}).setdefault(relative, found)
        return self.marks[found]

    def shadowed_by(self, position, budget):
        """(the earlier mark that took the findings the mark at `position` matches, or None; whether that was
        checked to the end). `budget`: a one-item list, the comparisons left in the scan (SHADOW_BUDGET), spent
        one per taken file; past it, the answer is (None, False), not known.

        Only the marks that took nothing are asked, each against the files of the findings of its class that
        another mark took: the cost of the scope's patterns, a pattern for each file.
        """
        mark = self.marks[position]
        own = re.compile(pattern_regex(mark['in']))
        for relative, taker in self.taken.get((mark['code'], mark.get('to')), {}).items():
            if budget[0] <= 0:
                return None, False
            budget[0] -= 1
            if own.fullmatch('/' + relative):
                return taker, True
        return None, True
