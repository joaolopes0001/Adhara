"""Harness conventions: the files Claude Code (with its plugins) loads by itself, and those the AGENTS.md convention loads.

Fixed, versioned tables (rules: docs/reading-model.md, section "Harness conventions"). A table says which
files of a detected base a harness loads always and which on a trigger; the scanner makes them starting
points with origin `convention`, apart from the scope the author declares. Detection is by existence only:
`claude-code` and `agents-md` at an opened root, `claude-plugin` at every folder with
`.claude-plugin/plugin.json`. Also here: the hook commands of the Claude Code settings and of a plugin, and
the path fields of a plugin manifest, which are relative to the plugin root.
"""
from __future__ import annotations

import hashlib
import json
import os
import posixpath
import re
import shlex

try:
    from .scope import _pattern, pattern_regex
except ImportError:
    from scope import _pattern, pattern_regex

# Each rule: name, patterns relative to the base, `always` or `trigger`, and a condition on the file:
# `no-paths` / `paths` (the `paths:` key of a rule's frontmatter), `no-claude-memory` (none of CLAUDE.md,
# .claude/CLAUDE.md and CLAUDE.local.md at the base). In a table the first rule that matches names the file.
# Facts of the harnesses: Claude Code memory, rules, skills, sub-agents, commands, output styles and plugins
# (code.claude.com/docs/en/memory, skills, sub-agents, plugins-reference); AGENTS.md (agents.md, Codex).
TABLES = {
    'agents-md': {'version': 1, 'rules': (
        ('instructions', ('AGENTS.md',), 'always', None),
        ('nested-instructions', ('**/AGENTS.md',), 'trigger', None),
        ('skills', ('.agents/skills/*/SKILL.md',), 'trigger', None),
    )},
    'claude-code': {'version': 1, 'rules': (
        ('memory', ('CLAUDE.md', '.claude/CLAUDE.md'), 'always', None),
        ('local-memory', ('CLAUDE.local.md',), 'always', None),
        ('rules', ('.claude/rules/**/*.md',), 'always', 'no-paths'),
        ('path-rules', ('.claude/rules/**/*.md',), 'trigger', 'paths'),
        # Claude Code reads AGENTS.md only when the CLAUDE.md family is absent.
        ('agents-md', ('AGENTS.md',), 'always', 'no-claude-memory'),
        ('nested-memory', ('**/CLAUDE.md',), 'trigger', None),
        ('skills', ('**/.claude/skills/*/SKILL.md',), 'trigger', None),
        ('agents', ('.claude/agents/**/*.md',), 'trigger', None),
        ('commands', ('.claude/commands/**/*.md',), 'trigger', None),
        ('output-styles', ('.claude/output-styles/*.md',), 'trigger', None),
    )},
    'claude-plugin': {'version': 1, 'rules': (
        ('skills', ('skills/*/SKILL.md',), 'trigger', None),
        ('agents', ('agents/**/*.md',), 'trigger', None),
        ('commands', ('commands/**/*.md',), 'trigger', None),
        ('output-styles', ('output-styles/*.md',), 'trigger', None),
    )},
}
# The order a file's start takes its label from: AGENTS.md first is the AGENTS.md convention, even where
# Claude Code also reads it.
HARNESSES = ('agents-md', 'claude-code', 'claude-plugin')
CLAUDE_MEMORY = ('CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md')
PLUGIN_MANIFEST = '.claude-plugin/plugin.json'
# Path fields of plugin.json, relative to the plugin root (`./…`), and the rule a custom folder extends.
PLUGIN_FIELDS = ('commands', 'agents', 'skills', 'hooks', 'mcpServers', 'outputStyles', 'lspServers')
PLUGIN_FOLDERS = {'commands': ('commands', ('{}/**/*.md',)), 'agents': ('agents', ('{}/**/*.md',)),
                  'skills': ('skills', ('{}/*/SKILL.md', '{}/SKILL.md')), 'outputStyles': ('output-styles', ('{}/*.md',))}
# Claude Code settings that hold hooks, relative to the project folder (the one that holds `.claude/`).
SETTINGS = ('.claude/settings.json', '.claude/settings.local.json')
LOCAL_SETTINGS = '.claude/settings.local.json'


def table(harness):
    return f'{harness}@{TABLES[harness]["version"]}'


def signature():
    """Hash of every table as written: a report whose tables differ was read by other conventions."""
    data = {name: {'version': value['version'], 'rules': [list(rule[:1]) + [list(rule[1]), *rule[2:]] for rule in value['rules']]}
            for name, value in sorted(TABLES.items())}
    return hashlib.sha256(json.dumps(data, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


class Rules:
    """The rules of one harness at one base, compiled once: `match` gives the first rule whose pattern and
    condition hold, as (rule, loads, pattern), or None. One alternation rejects the files no rule names."""

    def __init__(self, harness, extra=()):
        self.harness = harness
        rules = list(TABLES[harness]['rules'])
        for name, patterns in extra:
            # A plugin folder named in plugin.json supplements the default one, under the same rule.
            default = next(rule for rule in rules if rule[0] == name)
            rules.append((name, tuple(patterns), default[2], default[3]))
        self.rules = [(name, [(pattern, re.compile(pattern_regex(pattern))) for pattern in patterns], loads, when)
                      for name, patterns, loads, when in rules]
        self.any = re.compile('|'.join(f'(?:{compiled.pattern})' for _, items, _, _ in self.rules for _, compiled in items))

    def patterns(self, rule):
        """Every pattern of a rule, those a plugin manifest adds included."""
        return [pattern for name, items, _, _ in self.rules if name == rule for pattern, _ in items]

    def match(self, relative, paths=None, claude_memory=True):
        """`paths`: whether the file's frontmatter has `paths:` (None when unknown: counted as without).
        `claude_memory`: whether the base has a file of the CLAUDE.md family."""
        target = '/' + relative
        if not self.any.fullmatch(target):
            return None
        for name, items, loads, when in self.rules:
            if when == 'paths' and not paths or when == 'no-paths' and paths or when == 'no-claude-memory' and claude_memory:
                continue
            for pattern, compiled in items:
                if compiled.fullmatch(target):
                    return name, loads, pattern
        return None


def plugin_fields(data, locations):
    """[(field, value, offset)] of the path fields of a parsed plugin.json (`locations`: its strings with their
    JSON route and offset), each value a string or an item of a list of strings. An inline object (hooks,
    mcpServers) is not a path."""
    if not isinstance(data, dict):
        return []
    return [(route[0], value, offset) for route, value, offset in locations
            if route and route[0] in PLUGIN_FIELDS and (len(route) == 1 or len(route) == 2 and type(route[1]) is int) and value.strip()]


def plugin_folder(value):
    """A plugin path field value as a normalized path relative to the plugin root, or None (absolute,
    above the root, a URL, a variable or a glob)."""
    value = value.strip()
    if not value or value.startswith(('/', '~')) or '$' in value or re.match(r'^[a-zA-Z][a-zA-Z0-9+.-]*:', value) or any(c in value for c in '*?[]{}'):
        return None
    normalized = posixpath.normpath(value)
    if normalized in {'.', '..'} or normalized.startswith('../'):
        return None
    try:
        _pattern(normalized, 'plugin')
    except ValueError:
        return None
    return normalized


def plugin_rules(fields):
    """[(rule, patterns)] that the path fields of a plugin.json add to the plugin table."""
    result = []
    for field, value, _ in fields:
        if field not in PLUGIN_FOLDERS:
            continue
        folder = plugin_folder(value)
        if folder is None:
            continue
        rule, shapes = PLUGIN_FOLDERS[field]
        if folder.endswith('.md'):
            result.append((rule, (folder,)))
        else:
            result.append((rule, tuple(shape.format(folder) for shape in shapes)))
    return result


def hook_commands(data, locations):
    """(event, matcher, command, offset) of each hook of type `command` (route `hooks.<Event>[i].hooks[j].command`)
    of a parsed settings file, plugin hooks file or plugin.json (inline `hooks`); `locations` as in plugin_fields."""
    events = data.get('hooks') if isinstance(data, dict) else None
    if not isinstance(events, dict):
        return []
    offsets = {route: offset for route, _, offset in locations if len(route) == 6 and route[0] == 'hooks' and route[-1] == 'command'}
    result = []
    for event, groups in events.items():
        if not isinstance(groups, list):
            continue
        for index, group in enumerate(groups):
            hooks = group.get('hooks') if isinstance(group, dict) else None
            if not isinstance(hooks, list):
                continue
            matcher = group.get('matcher')
            for position, hook in enumerate(hooks):
                if not isinstance(hook, dict) or hook.get('type') != 'command' or not isinstance(hook.get('command'), str):
                    continue
                offset = offsets.get(('hooks', event, index, 'hooks', position, 'command'))
                if offset is not None and hook['command'].strip():
                    result.append((event, matcher if isinstance(matcher, str) and matcher else None, hook['command'], offset))
    return result


# What a hook command runs: its first token, or the script an interpreter (or a runner such as npx) is given.
INTERPRETER = re.compile(r'(?:python[\d.]*|pypy[\d.]*|node|nodejs|bash|sh|zsh|dash|ksh|fish|deno|bun|bunx|ruby|perl|php|'
                         r'uv|uvx|npx|pnpx|pnpm|yarn|tsx|ts-node|pwsh|powershell)')
# Runners whose first operand is a package to fetch (`npx @biomejs/biome`), never a file of the project;
# `pnpm dlx` and `yarn dlx` too.
PACKAGE_RUNNER = {'npx', 'pnpx', 'bunx', 'uvx'}
# Commands that run the command after them, each with the options that take a value; `timeout` also
# takes its duration before the command.
WRAPPER = {'env': {'-u', '--unset', '-C', '--chdir'}, 'exec': {'-a'}, 'time': {'-f', '--format', '-o', '--output'},
           'nohup': set(), 'nice': {'-n', '--adjustment'}, 'timeout': {'-s', '--signal', '-k', '--kill-after'},
           'sudo': {'-u', '--user', '-g', '--group', '-h', '--host', '-p', '--prompt', '-C', '--close-from',
                    '-D', '--chdir', '-r', '--role', '-t', '--type', '-T', '--command-timeout', '-U', '--other-user'},
           'command': set()}
ASSIGNMENT = re.compile(r'[A-Za-z_]\w*=')
SCRIPT = ('.py', '.sh', '.bash', '.zsh', '.fish', '.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.rb', '.pl', '.php', '.ps1')
SHELL = {'sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'}
SHORT_OPTIONS = re.compile(r'-[A-Za-z]+')
OPERATOR = re.compile(r'[();<>|&]+')
PROJECT_DIR = re.compile(r'\$(?:\{CLAUDE_PROJECT_DIR\}|CLAUDE_PROJECT_DIR(?!\w))')
PLUGIN_ROOT = re.compile(r'\$(?:\{CLAUDE_PLUGIN_ROOT\}|CLAUDE_PLUGIN_ROOT(?!\w))')


def inline_code(name, token):
    """Whether `token` gives the interpreter `name` its code inline, so that what follows is code, not a file:
    `-c` of a shell or of Python, also among other short options (`bash -lc`, `python3 -Bc`); `-e` of the others
    (`node -e`, `perl -ne`; for a shell, `-e` only stops at the first error), `-p` of Node, `-r` of PHP;
    `-Command` of PowerShell; `--eval` and `--command`."""
    if token in {'--eval', '--command', '--print'}:
        return True
    if name in {'pwsh', 'powershell'}:
        return token.lower() in {'-c', '-command', '-e', '-ec', '-encodedcommand'}
    if not SHORT_OPTIONS.fullmatch(token):
        return False
    letters = token[1:]
    if name in SHELL or name.startswith(('python', 'pypy')):
        return 'c' in letters
    return 'e' in letters or (name in {'node', 'nodejs', 'bun'} and letters == 'p') or (name == 'php' and 'r' in letters)


def program(tokens):
    """Index of the program a command runs: past the `VAR=value` assignments and the wrappers (`env`,
    `nice -n 10`, `timeout 5`, `sudo -u root`…) with their options."""
    index = 0
    while index < len(tokens):
        token = tokens[index]
        if ASSIGNMENT.match(token):
            index += 1
            continue
        wrapper = WRAPPER.get(os.path.basename(token))
        if wrapper is None:
            return index
        index += 1
        duration = os.path.basename(token) == 'timeout'
        while index < len(tokens) and (tokens[index].startswith('-') or duration):
            if not tokens[index].startswith('-'):
                duration = False  # the duration of `timeout`
            elif tokens[index] in wrapper:
                index += 1  # the option's value
            index += 1
    return index


def hook_target(command, project, plugin=None):
    """What a hook command names as a file: ('target', token, path, direct) or (why, token, None, False).

    The command is split as POSIX shell up to the first operator, and the program is the first token past
    the assignments and the wrappers (`program`). `$CLAUDE_PROJECT_DIR` is the project folder in the project's
    settings; in a plugin hook it is the user's project, which the reader does not know, and only
    `${CLAUDE_PLUGIN_ROOT}`, the plugin root, is expanded. A relative path is from the project folder (the
    working directory of the session), so in a plugin hook it is not known either. A program with a `/` or a script extension is the target itself
    (`direct`: it needs the execute bit); one that is not an interpreter is a program on the PATH. After an
    interpreter, the target is the first argument with a script extension or, with none, the first with a
    `/`; options, a package (`@scope/pkg`, `npm:x`, `jsr:@std/x`, the operand of npx, `pnpm dlx`…) and what
    follows inline code (`inline_code`) are not. Why there is no target: `variable` (another variable or a command
    substitution), `shell` (the text does not split as shell) or `none`.
    """
    lexer = shlex.shlex(command, posix=True, punctuation_chars=True)
    lexer.whitespace_split = True
    try:
        tokens = list(lexer)
    except ValueError:
        return 'shell', None, None, False
    tokens = tokens[:next((index for index, token in enumerate(tokens) if OPERATOR.fullmatch(token)), len(tokens))]

    def expand(token):
        expanded = PLUGIN_ROOT.sub(lambda _: plugin, token) if plugin is not None else PROJECT_DIR.sub(lambda _: project, token)
        return expanded, '$' in expanded or '`' in expanded

    def found(token, expanded, direct):
        if plugin is not None and not PLUGIN_ROOT.search(token) and not expanded.startswith(('/', '~')):
            # The shell of a plugin hook runs in the project of whoever uses the plugin, which is not known.
            return 'variable', token, None, False
        path = expanded if expanded.startswith(('/', '~')) else posixpath.normpath(posixpath.join(project, expanded))
        return 'target', token, path, direct

    start = program(tokens)
    if start == len(tokens):
        return 'none', None, None, False
    expanded, opaque = expand(tokens[start])
    if opaque:
        return 'variable', tokens[start], None, False
    name = os.path.basename(expanded)
    if not INTERPRETER.fullmatch(name):
        if '/' in expanded or expanded.endswith(SCRIPT):
            return found(tokens[start], expanded, True)
        return 'none', None, None, False  # a program on the PATH (`prettier --write`): no file of the project
    package = name in PACKAGE_RUNNER
    script = slashed = variable = None
    operands = 0
    for token in tokens[start + 1:]:
        if inline_code(name, token):
            break
        if token.startswith('-'):
            continue
        operands += 1
        if operands == 1 and name in {'pnpm', 'yarn'} and token == 'dlx':
            package = True
            continue
        if package:
            package = False
            continue  # the package the runner fetches
        expanded, opaque = expand(token)
        if not opaque and (token.startswith('@') or ':' in token):
            continue  # a package, not a file
        candidate = (token, expanded, opaque)
        if expanded.endswith(SCRIPT):
            script = script or candidate
        elif '/' in expanded:
            slashed = slashed or candidate
        elif opaque:
            variable = variable or token  # `$(…)` splits into `$` and an operator
    chosen = script or slashed
    if chosen is None:
        return ('variable', variable, None, False) if variable else ('none', None, None, False)
    if chosen[2]:
        return 'variable', chosen[0], None, False
    return found(chosen[0], chosen[1], False)


def hook_evidence(event, matcher, command):
    """`Event[matcher]: command`, the evidence of a hook relation."""
    return f'{event}[{matcher}]: {command}' if matcher else f'{event}: {command}'


# Claude Code expands `@path` imports up to this many hops from the file that is loaded.
IMPORT_HOPS = 4
# Harnesses that load files always (a plugin loads its files on a trigger only).
ALWAYS = ('claude-code', 'agents-md')


def loaded_import(edge):
    """Whether Claude Code loads the target of an `import` relation: it resolves `@path` from the importing
    file only, so a target the reader found by another step (the root, a unique name or suffix…) is not
    loaded. An unresolved target counts when it is the path written from that file (outside the open
    projects, not inventoried), not when it is one the probe found above the root."""
    if edge['resolvedBy'] is not None:
        return edge['resolvedBy'] == 'file'
    written = os.path.expanduser(edge['raw'])
    return edge['target'] == os.path.abspath(os.path.join(os.path.dirname(edge['source']), written))


def always_loaded(model):
    """What each detected harness loads always, from a scanned model: {harness: {table, files, complete}}.

    files: [{node, source: convention|import, rule | via}], each file once. Under `claude-code`, the files of
    the always rules plus the closure of their `@` imports (relations `import`, written outside code, that
    the harness loads: `loaded_import`) up to IMPORT_HOPS; under `agents-md`, the root AGENTS.md. `complete`
    is false when a size or a part of the closure is not known: an import target outside the reading or not
    inventoried, a file of the closure not analysed, a rule whose frontmatter was not read, relations cut by
    the limit. A missing import target, or one found only by another step, is left out, as the harness
    leaves it. Only the bases at the model's roots count: a part of a model (one root
    of several, in the reading of changes) keeps the stats of the whole.
    """
    conventions = model['stats'].get('conventions') or {}
    if not conventions.get('enabled'):
        return {}
    nodes = {node['id']: node for node in model['nodes']}
    roots = {root['path'] for root in model['roots']}
    detected = [item['harness'] for item in conventions.get('detected', []) if item['base'] in roots]
    imports = {}
    for edge in model['edges']:
        if edge['kind'] == 'import' and loaded_import(edge):
            imports.setdefault(edge['source'], []).append(edge['target'])
    result = {}
    for name in ALWAYS:
        if name not in detected:
            continue
        order = [rule[0] for rule in TABLES[name]['rules'] if rule[2] == 'always']
        files, seen, complete = [], set(), True
        for item in sorted((item for item in conventions.get('rules', []) if item['harness'] == name and item['loads'] == 'always' and item['base'] in roots),
                           key=lambda item: (item['base'], order.index(item['rule']))):
            complete = complete and not item.get('unread')
            for node in item['files']:
                if node not in seen and node in nodes:
                    seen.add(node)
                    files.append({'node': node, 'source': 'convention', 'rule': item['rule']})
        if name == 'claude-code':
            level = [item['node'] for item in files]
            for _ in range(IMPORT_HOPS):
                following = []
                for source in level:
                    if nodes[source].get('analysis') in {'partial', 'skipped'}:
                        complete = False
                    for target in imports.get(source, ()):
                        record = nodes.get(target)
                        if target in seen or record is None or record['kind'] == 'directory':
                            continue
                        seen.add(target)
                        if record['status'] != 'resolved':
                            complete = complete and record['status'] == 'missing'
                            continue
                        files.append({'node': target, 'source': 'import', 'via': source})
                        following.append(target)
                level = following
            if not (model['stats'].get('relations') or {}).get('complete', True):
                complete = False
        if any(nodes[item['node']].get('bytes') is None for item in files):
            complete = False
        result[name] = {'table': table(name), 'files': files, 'complete': complete}
    return result
