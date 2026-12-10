"""Declared package scope: runtime workspace, local files, entries, implicit loads (version 1), and the folders
the reader leaves out (`exclude`, version 2).

Pattern syntax: docs/reading-model.md, section "Scope declaration". Patterns are matched by this module
only, never by fnmatch. A declaration never resolves or hides a reference by itself: the scanner counts every
absorption, and every folder an `exclude` pattern leaves out.
"""
from __future__ import annotations

import re
import unicodedata
from functools import lru_cache

try:
    from .texts import say
except ImportError:
    from texts import say

KINDS = ('runtimeWorkspace', 'localFiles', 'entries', 'implicitLoads')
ABSORBING = frozenset(KINDS[:2])
STARTING = frozenset(KINDS[2:])
MAX_PATTERNS = 200
MAX_PATTERN_LENGTH = 300
# Bidirectional embeddings and isolates turn a text around on screen; control characters hide in it.
BIDI = frozenset(range(0x202A, 0x202F)) | frozenset(range(0x2066, 0x206A)) | {0x200E, 0x200F, 0x061C}


def _pattern(value, kind):
    if not isinstance(value, str) or not 1 <= len(value) <= MAX_PATTERN_LENGTH:
        raise ValueError(say('{kind}: each pattern must be a text of 1 to {max} characters.', kind=kind, max=MAX_PATTERN_LENGTH))
    if '\\' in value or any(ord(c) in BIDI or unicodedata.category(c) == 'Cc' for c in value):
        raise ValueError(say('{kind}: a pattern with a backslash, a control character or a text direction mark is not accepted.', kind=kind))
    if any('\ud800' <= c <= '\udfff' for c in value):
        raise ValueError(say('{kind}: a pattern with a character that is not valid UTF-8 (a JSON escape such as \\udcff) is not accepted.', kind=kind))
    if value.startswith('/'):
        raise ValueError(say('{kind}: the pattern {pattern} must be relative to the root, without a leading /.', kind=kind, pattern=value))
    segments = (value[:-1] if value.endswith('/') else value).split('/')
    if any(segment in {'', '.', '..'} for segment in segments):
        raise ValueError(say('{kind}: the pattern {pattern} has an empty, "." or ".." segment.', kind=kind, pattern=value))
    return value


def _harness_folders():
    # Imported here: harness imports this module.
    try:
        from .harness import CONFIG_FOLDERS, CONFIG_PATHS
    except ImportError:
        from harness import CONFIG_FOLDERS, CONFIG_PATHS
    return CONFIG_FOLDERS, CONFIG_PATHS


GLOB = re.compile('[*?]')


def _meets(mine, theirs):
    """Whether a segment of a pattern and one of a harness path may name the same folder (two globs: maybe)."""
    if not GLOB.search(theirs):
        return re.fullmatch(_segment(mine), theirs) is not None
    if not GLOB.search(mine):
        return re.fullmatch(_segment(theirs), mine) is not None
    return True


def _names(segments, path):
    """Whether a pattern of `segments` may name a folder whose path ends with the harness `path` (a tuple of
    CONFIG_PATHS), at any level. A `**` on either side stands for any number of folders, and a folder the harness
    path names by itself (`.claude`, `skills`) must meet a segment of the pattern other than `**`: `**/skills` names
    `.claude/skills`, while `**/fixtures` does not name `.claude/agents/fixtures` nor `.claude/skills/fixtures`."""
    @lru_cache(maxsize=None)
    def ends(mine, theirs, named):
        if theirs == 0:
            return named
        if mine == 0:
            return False
        if segments[mine - 1] == '**':
            return any(ends(mine - 1, rest, named) for rest in range(theirs + 1))
        if path[theirs - 1] == '**':
            return any(ends(rest, theirs - 1, named) for rest in range(mine + 1))
        return (_meets(segments[mine - 1], path[theirs - 1])
                and ends(mine - 1, theirs - 1, named or not GLOB.search(path[theirs - 1])))
    return ends(len(segments), len(path), False)


def folder_form(pattern):
    """The folder an `exclude` pattern names, which it leaves out with all it holds: a final `/` or `/**` names
    the folder itself, so `archive/` and `archive/**` leave out what `archive` does."""
    segments = (pattern[:-1] if pattern.endswith('/') else pattern).split('/')
    while len(segments) > 1 and segments[-1] == '**':
        segments.pop()
    return '/'.join(segments)


def _exclude(value):
    """An `exclude` pattern: a valid pattern that names neither every folder nor a folder a harness reads, its
    configuration folder or one the tables name below it or in a plugin."""
    value = _pattern(value, 'exclude')
    segments = folder_form(value).split('/')
    if all(segment == '**' for segment in segments):
        raise ValueError(say('exclude: the pattern {pattern} would leave out the whole root.', pattern=value))
    # The folder a pattern leaves out is the one its last segment names: a glob there may name a folder a harness
    # reads, at any level (`.claude` named first, the folder most projects have).
    folders, paths = _harness_folders()
    last = re.compile(_segment(segments[-1]))
    folder = next((name for name in sorted(folders, key=lambda name: (name != '.claude', name)) if last.fullmatch(name)), None)
    folder = folder or next(('/'.join(path) for path in sorted(paths, key=lambda path: (path[0] != '.claude', path)) if _names(tuple(segments), path)), None)
    if folder is not None:
        raise ValueError(say('exclude: the pattern {pattern} may leave out {folder}, a folder a harness reads.', pattern=value, folder=folder))
    return value


def validate_scope(value):
    """Validate a declaration of version 1, or of version 2 (version 1 with `exclude`), rejecting unknown fields
    and wrong types. A version-1 declaration comes back as it always did, without `exclude`."""
    if not isinstance(value, dict):
        raise ValueError(say('The scope declaration must be a JSON object.'))
    version = value.get('version') if type(value.get('version')) is int else None
    if version not in {1, 2} and 'exclude' in value:
        # `2.0` or "2" with exclude: the version is what is wrong, not the field.
        raise ValueError(say('Incompatible scope version; use version: 1 or 2.'))
    fields = {'version', *KINDS, *(('exclude',) if version == 2 else ())}
    unknown = sorted(str(key) for key in value if key not in fields)
    if unknown:
        # Embedded declarations come from inspected files: echo a bounded sample only.
        sample = ', '.join(repr(key[:60]) if len(key) <= 60 else repr(key[:60]) + '…' for key in unknown[:5])
        if len(unknown) > 5:
            raise ValueError(say('Unknown field in the scope declaration: {sample} (and {more} more).', sample=sample, more=len(unknown) - 5))
        raise ValueError(say('Unknown field in the scope declaration: {sample}.', sample=sample))
    if version not in {1, 2}:
        raise ValueError(say('Incompatible scope version; use version: 1 or 2.'))
    result, total = {'version': version}, 0
    for kind in (*KINDS, 'exclude') if version == 2 else KINDS:
        patterns = value.get(kind, [])
        if not isinstance(patterns, list):
            raise ValueError(say('{kind} must be a list of patterns.', kind=kind))
        total += len(patterns)
        if total > MAX_PATTERNS:
            raise ValueError(say('The scope declaration takes at most {max} patterns in all.', max=MAX_PATTERNS))
        result[kind] = [_exclude(pattern) if kind == 'exclude' else _pattern(pattern, kind) for pattern in patterns]
        # `archive`, `archive/` and `archive/**` name one folder: the second could never leave out anything.
        if len(set(map(folder_form, result[kind]) if kind == 'exclude' else result[kind])) != len(result[kind]):
            raise ValueError(say('{kind}: repeated pattern.', kind=kind))
    return result


def _literal(chunk):
    return ''.join('[^/]' if c == '?' else re.escape(c) for c in chunk)


def _leftmost(unit, chunk):
    """Consume units up to the leftmost place where `chunk` matches, then `chunk`.

    A unit is consumed only where `chunk` does not start, so there is exactly one
    way to match and backtracking never multiplies. For globs the leftmost place
    is exact: a later occurrence never leaves more room for what follows.
    """
    return f'(?:(?!{chunk}){unit})*{chunk}'


def _segment(segment):
    """One segment glob, never crossing '/'. A naive translation of `*a*a*a*c`
    backtracks exponentially on a long segment of `a`; this one is linear."""
    chunks = segment.split('*')
    if len(chunks) == 1:
        return _literal(segment)
    result = _literal(chunks[0])
    for chunk in chunks[1:-1]:
        if chunk[:1] not in {'', '?'}:
            # Same leftmost match, cheaper: only the chunk's first character needs a lookahead.
            first, rest = re.escape(chunk[0]), _literal(chunk[1:])
            result += f'(?:[^/{first}]|{first}(?!{rest}))*' if rest else f'[^/{first}]*'
            result += first + rest
        elif chunk:
            result += _leftmost('[^/]', _literal(chunk))
    return result + '[^/]*' + _literal(chunks[-1])


def pattern_regex(pattern):
    """Regex source matched against '/' + relative path; deterministic, no fnmatch.

    Every repetition except the last commits to its leftmost match, at segment
    level too (the groups of segments between `**`), so the cost stays linear in
    the path and polynomial of low degree in the pattern.
    """
    directory = pattern.endswith('/')
    segments = []
    for segment in (pattern[:-1] if directory else pattern).split('/'):
        # `**/**` matches exactly what `**` matches.
        if not (segment == '**' and segments and segments[-1] == '**'):
            segments.append(segment)
    if directory and segments[-1] == '**':
        directory = False  # `dir/**/` is `dir/**`: everything below dir.
    groups = [[]]
    for segment in segments:
        if segment == '**':
            groups.append([])
        else:
            groups[-1].append(segment)

    def sequence(chunk):
        return ''.join('/' + _segment(segment) for segment in chunk)

    result = sequence(groups[0])
    if len(groups) > 1:
        for chunk in groups[1:-1]:
            # (?![^/]) pins the chunk's last glob to the end of its path segment, so the
            # lookahead in _leftmost never mistakes a segment prefix for a match.
            result += _leftmost('/[^/]+', sequence(chunk) + '(?![^/])')
        # A final `**` matches one or more segments, so `dir/**` never matches dir itself.
        result += '(?:/[^/]+)*' + sequence(groups[-1]) if groups[-1] else '(?:/[^/]+)+'
    if directory:
        # The directory itself (a reference written as `dir/` or `dir`) and everything below.
        result += '(?:/[^/]+)*'
    return result


def matches(pattern, relative):
    return re.fullmatch(pattern_regex(pattern), '/' + relative) is not None


class Declaration:
    """Ordered patterns of one declaration with first-match counters.

    Each group is one alternation, so matching a path costs one regex call even
    with 200 patterns; Python alternation keeps the declared order (first wins).
    """

    def __init__(self, scope, root=None):
        self.patterns = [{'kind': kind, 'pattern': pattern, 'references': 0, 'files': 0, **({'root': root} if root else {})}
                         for kind in KINDS for pattern in scope[kind]]
        self.absorbing = self._group(ABSORBING)
        self.starting = self._group(STARTING)

    def _group(self, kinds):
        indexes = [index for index, item in enumerate(self.patterns) if item['kind'] in kinds]
        if not indexes:
            return None
        return re.compile('|'.join(f'(?P<p{index}>{pattern_regex(self.patterns[index]["pattern"])})' for index in indexes))

    def first(self, group, relatives):
        """Index of the earliest declared pattern matching any candidate path, or None."""
        found = None
        for relative in relatives:
            match = group.fullmatch('/' + relative) if group is not None and relative else None
            if match:
                index = int(match.lastgroup[1:])
                found = index if found is None else min(found, index)
        return found


class Exclusion:
    """The `exclude` patterns of one declaration, in declared order, with what each left out.

    `folders` counts the folders the walk left out by a pattern, the first that matches (a link is never left
    out by a declaration); `references` the references resolved to a file that exists inside one of them.
    """

    def __init__(self, patterns, root=None):
        self.items = [{'pattern': pattern, 'folders': 0, 'references': 0, **({'root': root} if root else {})} for pattern in patterns]
        self.group = re.compile('|'.join(f'(?P<p{index}>{pattern_regex(folder_form(pattern))})' for index, pattern in enumerate(patterns))) if patterns else None

    def first(self, relative):
        """The item of the earliest declared pattern matching a folder's path relative to the root, or None."""
        match = self.group.fullmatch('/' + relative) if self.group is not None else None
        return self.items[int(match.lastgroup[1:])] if match else None

    def leaves(self, relative, plugin=None):
        """The item of the pattern that leaves out the folder at `relative`, or None: a folder a harness reads
        (`harness_folder`) is never left out, whatever pattern matches it."""
        item = self.first(relative)
        return None if item is None or harness_folder(relative.split('/'), plugin) else item


def _within(rest, path):
    """Whether the folder `rest` (segments) is the folder of the harness `path` (a tuple of CONFIG_PATHS): a `*`
    of the path is one folder, a final `**` one folder or more below it."""
    if path[-1] == '**':
        path = path[:-1]
        if len(rest) <= len(path):
            return False
    elif len(rest) != len(path):
        return False
    return all(theirs == '*' or theirs == mine for mine, theirs in zip(rest, path))


def harness_folder(segments, plugin=None):
    """The harness path (`.claude/rules/**`) naming the folder of `segments` (its path relative to a root), at
    any level, or None. `.claude/rules/old` is read by the harness wherever it lies, even when `exclude` names
    `**/old`, which the check of the declaration (`_names`) accepts. The paths of a plugin (`agents/**`) count
    only where `plugin(index)` says `segments[:index]` is a plugin root; without it, never."""
    folders, paths = _harness_folders()
    for start, name in enumerate(segments):
        if name not in folders and (plugin is None or not any(path[0] == name for path in paths) or not plugin(start)):
            continue
        for path in paths:
            if path[0] == name and _within(segments[start:], path):
                return '/'.join(path)
    return None
