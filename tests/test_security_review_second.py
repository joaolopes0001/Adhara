"""Bounds and races: the siblings of the limits in tests/test_security_review.py (lone surrogates in the shared
settings, caps on broken targets, on the objects of a manifest and on the cost of a declared scope, of the folders it
leaves out and of the marks of a project, links never asked about), editing under forced races and real concurrency, what a request refused for its size leaves behind, what of
the files outside the projects reaches the interface, names that are not UTF-8, the protected paths over HTTP and
the CLI.

Tests marked as expected failures state a limit the code does not yet keep.

Every test runs on a synthetic HOME inside a temporary folder; no folder of the machine is read.
"""
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import threading
import time
import unittest
from unittest import mock

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / 'server'))
import context  # noqa: E402
import editing  # noqa: E402
import external  # noqa: E402
import protected  # noqa: E402
import scanner  # noqa: E402
from workspace import Workspace  # noqa: E402
from tests.test_adversarial_external import Home  # noqa: E402
from tests.test_api_context import Fixture as ServerFixture, TOKEN  # noqa: E402

CANARY = 'CANARY7f3a'
LONE = '\\ud800'  # as written in a JSON file: valid UTF-8 on disk, a lone surrogate once parsed


def hook(matcher='', command='python3 scripts/h.py', event='PreToolUse'):
    """The text of a settings file with one hook; `matcher`, `command` and `event` go in as JSON source."""
    return '{"hooks": {"%s": [{"matcher": "%s", "hooks": [{"type": "command", "command": "%s"}]}]}}' % (event, matcher, command)


# ---------------------------------------------------------------------------------------------------------------
# Limits and refusals the specification asks for.
# ---------------------------------------------------------------------------------------------------------------

class SurrogateFindings(Home):
    def setUp(self):
        super().setUp()
        self.write(self.project / 'CLAUDE.md', '# Project\n')
        self.write(self.project / 'scripts' / 'h.py', 'pass\n')

    def test_R1_a_lone_surrogate_in_a_hook_of_the_shared_settings_stops_no_opening(self):
        """A lone surrogate in the matcher, the event name or the command of a hook of `.claude/settings.json` (the file
        a repository versions) must not fail the opening: the hook names a script of the project, the relation
        carries the hook as its evidence, and `delta._evidence_hash` encodes it as strict UTF-8. `Workspace.open` and
        `refresh` would answer "Invalid request: a field has an unexpected type or format"."""
        for label, text in (('matcher', hook(matcher=LONE)), ('event', hook(event=LONE)), ('command', hook(command='python3 scripts/h.py ' + LONE))):
            with self.subTest(where=label):
                self.write(self.project / '.claude' / 'settings.json', text)
                shutil.rmtree(self.state)
                self.state.mkdir()
                self.assertTrue(Workspace(self.state).open(str(self.project))['nodes'])

    def test_R1_the_shared_settings_arriving_in_an_opened_project_do_not_stop_the_server_from_starting(self):
        """The file arrives in a project that is already open (a pull): the restored project must not end the server at
        startup with "Adhara did not start" and the text of the codec (a UnicodeEncodeError is a ValueError), which
        would last until workspace.json is edited by hand."""
        Workspace(self.state).open(str(self.project))
        self.write(self.project / '.claude' / 'settings.json', hook(matcher=LONE))
        self.assertEqual([root['path'] for root in Workspace(self.state).snapshot()['roots']], [str(self.project)])

    def test_R1_the_correction_proposed_for_S2_alone_leaves_the_local_settings_failing(self):
        """Encoding lone surrogates in `scanner.identity` is not enough: `suite_contract._hash`, which the audit of the
        reading calls with the same text, also encodes strictly. Every strict `encode` a text of a file reaches must
        hold."""
        def identity(*parts):
            return hashlib.sha256('\0'.join(map(str, parts)).encode('utf-8', 'surrogatepass')).hexdigest()[:20]
        self.write(self.project / '.claude' / 'settings.local.json', hook(command=LONE))
        with mock.patch.object(scanner, 'identity', identity):
            self.assertTrue(Workspace(self.state).open(str(self.project))['nodes'])


class ReaderCostFindings(Home):
    def test_R2_the_broken_targets_of_a_project_stop_with_the_relations_they_would_carry(self):
        """Every target a document names and the disk does not have would be a placeholder node and an observation:
        MAX_EDGES drops the relation, and must drop both with it. One megabyte of `[y](mN.md)` would give 62,337 of
        each, a model of 65 MB, and the reader takes 32 MB of text. Here the cap is lowered to 50."""
        self.write(self.project / 'docs' / 'a.md', ''.join(f'[y](missing-{index}.md)\n' for index in range(500)))
        with mock.patch.object(scanner, 'MAX_EDGES', 50):
            model = self.scan()
        placeholders = [node for node in model['nodes'] if 'missing-' in node['id']]
        self.assertLessEqual(len(placeholders), 50)
        self.assertLessEqual(len([issue for issue in model['issues'] if 'missing-' in json.dumps(issue)]), 50)

    @unittest.expectedFailure
    def test_R3_the_scope_a_project_declares_costs_no_more_than_a_few_times_its_reading(self):
        """The scope a project declares in its `agent-architecture.json` (200 patterns of 300 characters, the limits) is
        matched against every file. Each match is polynomial, as documented, but nothing bounds patterns x files x
        length of the path: with 8,000 files under a path of 2,400 characters the reading takes 109 s, under the
        workspace lock. Here 120 files: the declaration must not multiply the reading by more than 5."""
        folder = self.project
        for _ in range(12):
            folder = folder / ('a' * 200)
        for index in range(120):
            self.write(folder / f'f{index}.md', '# x\n')
        patterns = list(dict.fromkeys((('**/' if index % 2 else '') + '*a*a*a*a*a*/' * 20 + f'*{index}*' + '*a' * 100)[:300].rstrip('/')
                                      for index in range(200)))

        def seconds():
            best = None
            for _ in range(2):
                start = time.perf_counter()
                model = self.scan()
                spent = time.perf_counter() - start
                best = spent if best is None else min(best, spent)
            return best, model
        plain, _ = seconds()
        self.write(self.project / 'agent-architecture.json', json.dumps({'objects': [], 'relationships': [], 'scope': {
            'version': 1, 'runtimeWorkspace': patterns[:100], 'localFiles': patterns[100:], 'entries': [], 'implicitLoads': []}}))
        declared, model = seconds()
        self.assertEqual(model['scope']['source'], 'manifest')
        self.assertLess(declared / plain, 5, f'{plain:.2f}s without the declaration, {declared:.2f}s with it')

    @unittest.expectedFailure
    def test_R5_the_marks_a_project_declares_cost_no_more_than_a_few_times_its_reading(self):
        """The marks of the `expected` list (200 patterns of 300 characters, the limits) are one alternation, matched
        against the file of every finding of their class: findings x patterns x length of the path, as the declared
        scope is per file. With 1,000 broken links under a path of 3,500 characters the reading takes 52 s, against
        0.34 s without the marks. Here 80 findings: the marks must not multiply the reading by more than 5."""
        folder = self.project
        for _ in range(12):
            folder = folder / ('a' * 200)
        for index in range(80):
            self.write(folder / f'f{index}.md', f'# x\n[gone](gone-{index}.md)\n')
        patterns = list(dict.fromkeys((('**/' if index % 2 else '') + '*a*a*a*a*a*/' * 20 + f'*{index}*' + '*a' * 100)[:300].rstrip('/')
                                      for index in range(200)))

        def seconds():
            best = None
            for _ in range(2):
                start = time.perf_counter()
                model = self.scan()
                spent = time.perf_counter() - start
                best = spent if best is None else min(best, spent)
            return best, model
        plain, _ = seconds()
        self.write(self.project / 'agent-architecture.json', json.dumps({'expected': [{'code': 'broken', 'in': pattern, 'reason': 'r'} for pattern in patterns]}))
        marked, model = seconds()
        self.assertEqual(len(model['marks']), 200)
        self.assertLess(marked / plain, 5, f'{plain:.2f}s without the marks, {marked:.2f}s with them')

    @unittest.expectedFailure
    def test_R6_the_folders_a_project_leaves_out_cost_no_more_than_a_few_times_its_reading(self):
        """The `exclude` patterns of the scope (200 patterns of 300 characters, the limits) are one alternation, matched
        against every folder the walk lists, names-only part included (up to 200,000 names): folders x patterns x
        length of the path, as the other kinds are per file. With 3,000 folders the reading went from 1.0 s to 14.6 s.
        Here 120 folders under a path of 2,400 characters: the patterns must not multiply the reading by more than 5."""
        folder = self.project
        for _ in range(12):
            folder = folder / ('a' * 200)
        for index in range(120):
            self.write(folder / f'd{index}' / 'f.md', '# x\n')
        patterns = list(dict.fromkeys((('**/' if index % 2 else '') + '*a*a*a*a*a*/' * 20 + f'*{index}*' + '*a' * 100)[:300].rstrip('/')
                                      for index in range(200)))

        def seconds():
            best = None
            for _ in range(2):
                start = time.perf_counter()
                model = self.scan()
                spent = time.perf_counter() - start
                best = spent if best is None else min(best, spent)
            return best, model
        plain, _ = seconds()
        self.write(self.project / 'agent-architecture.json', json.dumps({'scope': {'version': 2, 'exclude': patterns}}))
        declared, model = seconds()
        self.assertEqual(len(model['scope']['exclude']), 200)
        self.assertLess(declared / plain, 5, f'{plain:.2f}s without the declaration, {declared:.2f}s with it')

    def test_R4_the_target_of_a_link_of_a_project_is_never_asked_about(self):
        """`listing_of` never asks a question that follows a link (`entry.is_dir()` does) of the names it lists: the
        target is a path the project chose, outside it and outside the home folder, and consulting it can mount an
        automount or wait on it with the workspace lock held. The answer would also show in the model, where a link
        named like an excluded folder would be a `symlink` node when its target is no folder and left out when it is
        one. No content of the target is read."""
        outside = self.base / 'net' / 'host' / 'target'

        def nodes():
            return sorted((node['relative'], node['kind'], node['status']) for node in self.scan()['nodes'])
        os.symlink(outside, self.project / 'node_modules')
        missing = nodes()
        outside.mkdir(parents=True)
        self.assertEqual(nodes(), missing)


class CorrectionFindings(Home):
    """Caps on the objects of a manifest and the name the log gives a static file."""

    @unittest.expectedFailure
    def test_V1_the_objects_a_manifest_declares_on_a_file_that_exists_have_a_cap(self):
        """An object a manifest declares on a file that exists carries no relation and no observation, so neither cap
        counts it, and each one stays in `objects`: a manifest of 250 KB of `{"path":"E.md"}` gives 15,622 objects
        and 3.5 MB of model; 120 such manifests (30 MB, the text budget) give 1,765,286 objects, a snapshot of 392 MB
        and 999 MB of memory, with `stats.relations` and `stats.observations` complete and no `limit` observation.
        What grows is the model the server keeps and sends, not only the memory of the scan. Here the cap is
        lowered to 50: twenty times the objects must not make a model many times larger."""
        self.write(self.project / 'CLAUDE.md', '# Project\n')

        def model(count):
            self.write(self.project / 'agent-architecture.json', json.dumps({'objects': [{'path': 'CLAUDE.md'}] * count, 'relationships': []}))
            with mock.patch.object(scanner, 'MAX_EDGES', 50):
                return self.scan()
        few, many = model(100), model(2000)
        self.assertLess(len(json.dumps(many)) / len(json.dumps(few)), 3, f"{len(few['objects'])} and {len(many['objects'])} objects, "
                        f"cut: {many['stats']['relations']['omitted']} relations, {many['stats']['observations']['omitted']} observations")


class CorrectionServerFindings(ServerFixture):
    def test_V2_a_static_file_reached_through_dot_segments_is_logged_by_its_name_alone(self):
        """The log names "a static file that was served" by the path as served, not as sent: a path with dot segments
        resolves to a served file while carrying any text, and `/TEXT/../app.js`, answered 200, is logged as
        `/app.js`. A browser resolves the segments before it sends the request, so no page reaches this, of another
        site or of the same: only a program that writes its own request line, which the guard takes only from the
        user who runs the server."""
        (self.base / 'app.js').write_text('1')
        with socket.create_connection(('127.0.0.1', self.server.server_port), timeout=5) as connection:
            connection.sendall(f'GET /text-chosen-by-the-sender/../app.js HTTP/1.1\r\nHost: 127.0.0.1:{self.server.server_port}\r\n\r\n'.encode())
            answer = b''
            while chunk := connection.recv(65536):
                answer += chunk
        self.assertTrue(answer.startswith(b'HTTP/1.0 200'), answer[:40])
        self.assertTrue(answer.endswith(b'\r\n\r\n1'), answer[-20:])
        self.assertNotIn('text-chosen-by-the-sender', sys.stderr.getvalue())


# ---------------------------------------------------------------------------------------------------------------
# Guarantees the code keeps.
# ---------------------------------------------------------------------------------------------------------------

class OutsideGuarantees(Home):
    def opened(self):
        shutil.rmtree(self.state)
        self.state.mkdir()
        workspace = Workspace(self.state)
        snapshot = workspace.open(str(self.project))
        seen = json.dumps(snapshot, ensure_ascii=False)
        for name in context.HARNESSES:
            try:
                seen += json.dumps(workspace.context(name, str(self.project)), ensure_ascii=False)
            except context.Refused:
                pass
        for node in snapshot['nodes']:
            if node['status'] == 'resolved' and node['kind'] != 'directory':
                try:
                    seen += workspace.content(node['id'])['text']
                except ValueError:
                    pass
        return seen + (self.state / 'workspace.json').read_text()

    def test_no_listing_asks_about_the_target_of_a_link_whatever_its_name(self):
        """Seen at the call and not in the model, which can hide one question behind another: every entry of every
        listing is wrapped, and a question that follows a link (`is_dir`, `is_file` or `stat` without
        `follow_symlinks=False`) is counted, for links named as a plain file, as the files and folders the harnesses
        read and as the excluded folders, at the root, in `.claude` and in a folder, to a folder, a file and
        nothing outside the project."""
        outside = self.base / 'net' / 'host'
        self.write(outside / 'folder' / 'x.md', '# x\n')
        self.write(outside / 'file.md', '# f\n')
        self.write(self.project / 'CLAUDE.md', '# Project\n[a](plain/x.md) [b](node_modules/x.md) @notes.md\n')
        names = ('plain', 'notes.md', 'node_modules', 'dist', '.venv', '.git', 'AGENTS.md', 'skills', 'rules', 'agents', 'commands',
                 'settings.local.json', 'MEMORY.md', 'agent-architecture.json', '.mcp.json', '.cursor', '.codex', 'hooks')
        links = 0
        for folder in (self.project, self.project / '.claude', self.project / 'sub'):
            folder.mkdir(exist_ok=True)
            for index, name in enumerate(names):
                if os.path.lexists(folder / name):
                    continue  # a file of the fixture
                os.symlink((outside / 'folder', outside / 'file.md', outside / 'missing')[index % 3], folder / name)
                links += 1
        followed, listed = [], []
        scandir = os.scandir

        class Entry:
            def __init__(self, entry):
                self.entry, self.name, self.path = entry, entry.name, entry.path
                listed.append(entry.path)

            def __fspath__(self):
                return self.entry.path

            def is_symlink(self):
                return self.entry.is_symlink()

            def inode(self):
                return self.entry.inode()

            def ask(self, question, follow_symlinks=True):
                if follow_symlinks and self.entry.is_symlink():
                    followed.append((question, self.name))
                return getattr(self.entry, question)(follow_symlinks=follow_symlinks)

            def is_dir(self, **options):
                return self.ask('is_dir', **options)

            def is_file(self, **options):
                return self.ask('is_file', **options)

            def stat(self, **options):
                return self.ask('stat', **options)

        class Listing:
            def __init__(self, path):
                self.entries = scandir(path)

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                self.entries.close()

            def __iter__(self):
                return (Entry(entry) for entry in self.entries)

            def close(self):
                self.entries.close()

        with mock.patch('os.scandir', Listing):
            model = self.scan()
        self.assertEqual(len([path for path in listed if os.path.islink(path) and path.startswith(str(self.project))]), links)
        self.assertEqual(followed, [])
        self.assertFalse([node['id'] for node in model['nodes'] if str(outside) in json.dumps(node)])
        # A link named like an excluded folder is left out whatever it points to; the others are listed as links.
        kinds = {(node['name'], node['kind']) for node in model['nodes'] if node['id'].startswith(str(self.project / 'sub'))}
        self.assertEqual({name for name, kind in kinds if kind == 'symlink'}, set(names) - scanner.EXCLUDED)

    def test_a_hook_command_of_the_user_reaches_the_interface_as_its_program_alone(self):
        """The command of a hook of the user's files "often carries a token". Whatever its form, the
        snapshot, the session context of every harness, the content route and the state hold no argument, assignment,
        header or inline script of it; `env`, `apiKeyHelper`, `statusLine` and the arguments of an MCP server neither."""
        self.write(self.project / 'CLAUDE.md', '# Project\n')
        self.write(self.project / '.cursor' / 'rules' / 'r.mdc', '---\nalwaysApply: true\n---\n')
        forms = ['./h.sh --token {c}', 'TOKEN={c} ./h.sh', 'env TOKEN={c} ./h.sh', 'env -u X TOKEN={c} node x.js', "curl -H 'Authorization: Bearer {c}' https://x/y",
                 'curl https://x/y?key={c}', 'bash -c "curl -H {c} x"', "sh -lc 'TOKEN={c} ./x'", 'node -e "{c}"', 'npx -y pkg@1 --key {c}', 'sudo -u {c} x',
                 'timeout -s {c} 5 x', '$CLAUDE_PROJECT_DIR/x.sh {c}', 'x && TOKEN={c} y', 'x; {c}', 'x | y {c}', '$(echo {c})', "'TOKEN={c}' x", 'TOKEN="{c}" x',
                 'export TOKEN={c}; x', 'x <<< {c}', 'x > /tmp/{c}', 'docker run -e TOKEN={c} img', 'git -c http.extraHeader={c} fetch', 'exec -a {c} x']
        for form in forms:
            command = form.format(c=CANARY)
            settings = {'hooks': {'SessionStart': [{'matcher': '', 'hooks': [{'type': 'command', 'command': command}]}],
                                  'PreToolUse': [{'matcher': 'Bash', 'hooks': [{'type': 'command', 'command': command}]}]},
                        'env': {'API_KEY': CANARY}, 'apiKeyHelper': command, 'statusLine': {'type': 'command', 'command': command}}
            self.write(self.home / '.claude' / 'settings.json', json.dumps(settings))
            self.write(self.home / '.cursor' / 'hooks.json', json.dumps({'version': 1, 'hooks': {'sessionStart': [{'command': command}]}}))
            self.write(self.home / '.codex' / 'hooks.json', json.dumps({'hooks': settings['hooks']}))
            self.write(self.home / '.cursor' / 'mcp.json', json.dumps({'mcpServers': {'s': {'command': 'x', 'args': [CANARY], 'env': {'T': CANARY},
                                                                                          'url': 'https://x?k=' + CANARY, 'headers': {'A': CANARY}}}}))
            self.write(self.home / '.codex' / 'config.toml', f'notify = ["x", "{CANARY}"]\n[mcp_servers.s]\ncommand = "x"\nargs = ["{CANARY}"]\nenv = {{ T = "{CANARY}" }}\n')
            with self.subTest(form=form):
                self.assertNotIn(CANARY, self.opened())

    def test_a_lone_surrogate_in_a_file_outside_the_projects_stops_no_opening(self):
        """A lone surrogate in the hooks of the user's files and of a folder above the project (in an archive extracted
        and opened at a subfolder, the attacker's) leaves the project opening."""
        self.write(self.project / 'CLAUDE.md', '# Project\n')
        self.write(self.home / 'w' / 'CLAUDE.md', '# Above\n')
        self.write(self.home / 'w' / 'scripts' / 'h.py', 'pass\n')
        for folder in (self.home, self.home / 'w'):
            for name in ('.claude/settings.json', '.claude/settings.local.json', '.codex/hooks.json'):
                for text in (hook(matcher=LONE), hook(event=LONE), hook(command=LONE), hook(command='python3 scripts/h.py ' + LONE)):
                    with self.subTest(file=str(folder / name), text=text):
                        self.write(folder / name, text)
                        self.opened()
                        (folder / name).unlink()

    def test_a_gitdir_reached_through_a_link_is_never_opened_whatever_name_it_was_asked_by(self):
        """The main checkout a `.git` file names through a link below the home folder or below the project is never
        opened, judged by the file really opened and not by the name asked for."""
        outside = self.base / 'net' / 'host'
        self.write(outside / '.git' / 'worktrees' / 'w' / 'gitdir', str(self.project / '.git') + '\n')
        self.write(self.project / 'CLAUDE.md', '# Project\n')
        os.symlink(outside, self.home / 'mirror')
        os.symlink(outside, self.project / 'vendor')
        opened, real_open, real_builtin = [], os.open, open

        def by_descriptor(path, flags, mode=0o777, *, dir_fd=None):
            descriptor = real_open(path, flags, mode, dir_fd=dir_fd)
            opened.append(os.readlink(f'/proc/self/fd/{descriptor}'))
            return descriptor

        def by_name(file, *arguments, **options):
            stream = real_builtin(file, *arguments, **options)
            if hasattr(stream, 'fileno'):
                opened.append(os.readlink(f'/proc/self/fd/{stream.fileno()}'))
            return stream
        for gitdir in (f'{self.home}/mirror/.git/worktrees/w', f'{self.project}/vendor/.git/worktrees/w', 'vendor/.git/worktrees/w',
                       f'{self.home}/../net/host/.git/worktrees/w', '../../../net/host/.git/worktrees/w', f'{outside}/.git/worktrees/w'):
            with self.subTest(gitdir=gitdir):
                self.write(self.project / '.git', f'gitdir: {gitdir}\n')
                del opened[:]
                with mock.patch('os.open', by_descriptor), mock.patch('builtins.open', by_name):
                    self.scan()
                self.assertTrue(any(path == str(self.project / 'CLAUDE.md') for path in opened))  # the recorder sees the reading
                self.assertEqual([path for path in opened if path.startswith(str(self.base / 'net'))], [])

    def test_names_that_are_not_utf8_are_left_out_and_stop_nothing(self):
        """A name that is not valid UTF-8, in each place a harness reads by convention, is reported on its folder and
        left out; the project opens, its context is answered, the state is saved and the server starts again."""
        root = os.fsencode(str(self.project))
        skill = b'---\nname: k\ndescription: d\n---\n[x](../AGENTS.md)\n'
        cases = {'file': {b'\xff.md': b'# x\n'}, 'folder with entries': {b'\xff/CLAUDE.md': b'@AGENTS.md\n', b'\xff/AGENTS.md': b'# y\n'},
                 'skill': {b'.claude/skills/\xff/SKILL.md': skill}, 'rule': {b'.claude/rules/caf\xe9.md': b'---\npaths: ["**/*.ts"]\n---\n'},
                 'agent': {b'.claude/agents/\xff.md': skill}, 'settings': {b'\xff/.claude/settings.json': hook().encode(), b'\xff/CLAUDE.md': b'x'},
                 'local settings': {b'\xff/.claude/settings.local.json': hook().encode(), b'\xff/CLAUDE.md': b'x'},
                 'plugin': {b'\xff/.claude-plugin/plugin.json': b'{"name":"p","skills":"./sk"}', b'\xff/sk/k/SKILL.md': skill},
                 'written as an escape': {b'AGENTS.md': b'[x](%FF.md) [y](caf%E9/CLAUDE.md)\n', b'\xff.md': b'x', b'caf\xe9/CLAUDE.md': b'x'}}
        for label, files in cases.items():
            with self.subTest(case=label):
                shutil.rmtree(self.project)
                self.write(self.project / 'AGENTS.md', '# Project\n')
                for relative, data in files.items():
                    path = root + b'/' + relative
                    os.makedirs(os.path.dirname(path), exist_ok=True)
                    with open(path, 'wb') as out:
                        out.write(data)
                shutil.rmtree(self.state)
                self.state.mkdir()
                workspace = Workspace(self.state)
                snapshot = workspace.open(str(self.project))
                self.assertTrue(any('not valid UTF-8' in issue['message'] for issue in snapshot['issues']))
                for node in snapshot['nodes']:
                    node['id'].encode('utf-8')
                    if node['kind'] == 'directory' and node['status'] == 'resolved':
                        workspace.context('claude-code', node['id'])
                workspace.refresh()
                self.assertEqual(len(Workspace(self.state).snapshot()['roots']), 1)


class EditingGuarantees(ServerFixture):
    def setUp(self):
        super().setUp()
        self.doc = self.project / 'pkg' / 'CLAUDE.md'
        self.outside = self.base / 'outside'
        self.outside.mkdir()
        self.target = self.outside / 'target.md'
        self.target.write_text('# Outside\n')
        self.assertEqual(self.post('/api/edit/enable', {'root': str(self.project)})[0], 200)

    def post(self, route, body):
        return self.call(route, body, method='POST')

    def save(self, text, path=None, base=None):
        path = Path(path or self.doc)
        return self.post('/api/edit/save', {'path': str(path), 'baseSha256': base or hashlib.sha256(path.read_bytes()).hexdigest(), 'text': text})

    def leftovers(self, folder=None):
        return [name for name in os.listdir(folder or self.doc.parent) if name.startswith('.aae-edit-')]

    def test_a_document_swapped_for_a_link_right_before_the_rename_never_writes_through_the_link(self):
        """The race forced at its narrowest: after the last check of the document (`_still_the_same`) another program
        puts a link to a file outside the project at its name. The rename replaces the link; the file outside is
        untouched."""
        checked = editing._still_the_same

        def then_swap(parent_fd, name, info, digest):
            checked(parent_fd, name, info, digest)
            os.unlink(name, dir_fd=parent_fd)
            os.symlink(self.target, name, dir_fd=parent_fd)
        with mock.patch.object(editing, '_still_the_same', then_swap):
            status, body = self.save('# Mine\n', base=hashlib.sha256(b'# Package\n').hexdigest())
        self.assertEqual(self.target.read_text(), '# Outside\n')
        self.assertFalse(self.doc.is_symlink())
        self.assertEqual((status, self.doc.read_text()), (200, '# Mine\n'), body)
        self.assertEqual(self.leftovers(), [])

    def test_a_folder_swapped_for_a_link_before_it_is_pinned_is_refused_and_nothing_is_written_there(self):
        """Between the checks by path and the opening of the folders, the folder of the document becomes a link to a
        folder outside the project that holds a file of the same name: nothing is read or written through it."""
        (self.outside / 'CLAUDE.md').write_text('# Package\n')  # the same bytes: the hash sent would match
        guarded = editing._guarded

        def then_swap(target, state_dirs):
            identities = guarded(target, state_dirs)
            os.rename(self.doc.parent, self.project / 'moved')
            os.symlink(self.outside, self.doc.parent)
            return identities
        with mock.patch.object(editing, '_guarded', then_swap):
            status, body = self.save('# Mine\n', base=hashlib.sha256(b'# Package\n').hexdigest())
        self.assertEqual((status, body.get('code')), (400, 'not-regular'), body)
        self.assertEqual((self.outside / 'CLAUDE.md').read_text(), '# Package\n')
        self.assertEqual(self.leftovers(self.outside) + self.leftovers(self.project / 'moved'), [])

    def test_a_folder_moved_and_replaced_after_it_was_pinned_takes_no_save_at_the_path(self):
        """After the folder was pinned and the temporary written, the folder is moved away and a link to a folder
        outside takes its path: the save is refused, the temporary is removed and the folder outside is untouched."""
        (self.outside / 'CLAUDE.md').write_text('# Package\n')
        checked = editing._still_the_same

        def then_move(parent_fd, name, info, digest):
            checked(parent_fd, name, info, digest)
            os.rename(self.doc.parent, self.project / 'moved')
            os.symlink(self.outside, self.doc.parent)
        with mock.patch.object(editing, '_still_the_same', then_move):
            status, body = self.save('# Mine\n', base=hashlib.sha256(b'# Package\n').hexdigest())
        self.assertEqual((status, body.get('code')), (409, 'folder-changed'), body)
        self.assertEqual((self.outside / 'CLAUDE.md').read_text(), '# Package\n')
        self.assertEqual((self.project / 'moved' / 'CLAUDE.md').read_text(), '# Package\n')
        self.assertEqual(self.leftovers(self.outside) + self.leftovers(self.project / 'moved'), [])

    def test_of_many_saves_of_one_base_at_once_exactly_one_wins_and_no_temporary_stays(self):
        """Real concurrency over HTTP, with no order forced: 16 saves of the same document from the same base. One is
        saved; each of the others is a conflict; the document holds the winner's text, whole."""
        base = hashlib.sha256(self.doc.read_bytes()).hexdigest()
        answers = {}

        def run(index):
            answers[index] = self.save(f'# Version {index}\n' + 'line\n' * 2000, base=base)
        threads = [threading.Thread(target=run, args=(index,)) for index in range(16)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=60)
        won = [index for index, (status, _) in answers.items() if status == 200]
        self.assertEqual(len(won), 1, {index: (status, body.get('code')) for index, (status, body) in answers.items()})
        self.assertEqual({body.get('code') for status, body in answers.values() if status != 200}, {'conflict'})
        self.assertEqual(self.doc.read_text(), f'# Version {won[0]}\n' + 'line\n' * 2000)
        self.assertEqual(self.leftovers(), [])

    def test_the_permission_of_a_place_never_reaches_a_path_written_another_way(self):
        """The permission of the project, asked through other spellings of a path and for files it does not hold:
        nothing but a file node of its own reading is read for editing or saved."""
        memory, user = self.memory / 'MEMORY.md', self.home / '.claude' / 'CLAUDE.md'
        os.symlink(self.target, self.project / 'link.md')
        self.write(self.project / 'node_modules' / 'x' / 'CLAUDE.md', '# Dependency\n')
        self.assertEqual(self.post('/api/refresh', {})[0], 200)
        project = str(self.project)
        paths = [str(memory), str(user), str(self.home / 'w' / 'CLAUDE.md'), str(self.target), f'{project}/../../.claude/CLAUDE.md', f'{project}/pkg/../../../.claude/CLAUDE.md',
                 f'/{project}/pkg/CLAUDE.md', f'{project}//pkg/CLAUDE.md', f'{project}/pkg/CLAUDE.md/', f'{project}/pkg/./CLAUDE.md', f'{project}/link.md', f'{project}/pkg',
                 f'{project}/node_modules/x/CLAUDE.md', f'{project}/pkg/claude.md', f'{project}/pkg/CLAUDE.md\x00', project, str(self.state / 'workspace.json')]
        for path in paths:
            with self.subTest(path=path):
                status, body = self.post('/api/edit/read', {'path': path})
                self.assertIn((status, body.get('code')), {(400, 'not-in-workspace'), (403, 'edit-not-granted')}, body)
                status, body = self.post('/api/edit/save', {'path': path, 'baseSha256': '0' * 64, 'text': 'x\n'})
                self.assertIn((status, body.get('code')), {(400, 'not-in-workspace'), (403, 'edit-not-granted')}, body)
        self.assertEqual((memory.read_text(), user.read_text(), self.target.read_text()), ('# Memory\n', '# User\n', '# Outside\n'))


class RequestGuarantees(ServerFixture):
    def raw(self, data, wait=5):
        with socket.create_connection(('127.0.0.1', self.server.server_port), timeout=wait) as connection:
            try:
                connection.sendall(data)
            except OSError:
                pass  # the server already answered and closed: what the intermittent test meets as BrokenPipeError
            answer = b''
            try:
                while chunk := connection.recv(65536):
                    answer += chunk
            except OSError:
                pass
            return answer

    def test_a_request_refused_for_its_size_changes_nothing_and_what_follows_it_is_never_served(self):
        """The server answers a body over the limit without reading it and closes; a client still writing sees a
        broken pipe. Nothing was done by then, and the bytes left unread are never taken as a request: a second
        request sent on the same connection, whole and valid, is not served."""
        head = f'Host: 127.0.0.1:{self.server.server_port}\r\nX-AAE-Token: {TOKEN}\r\nContent-Type: application/json\r\nConnection: keep-alive\r\n'.encode()
        second = json.dumps({'path': str(self.other)}).encode()
        pipelined = b'POST /api/open HTTP/1.1\r\n' + head + b'Content-Length: %d\r\n\r\n' % len(second) + second
        node = str(self.project / 'CLAUDE.md').encode()
        before = (self.state / 'workspace.json').read_bytes()
        for label, length, sent in (('a second request as the body', 300000, pipelined), ('the whole body, then a second request', 300000, b'{"node":"' + b'x' * 299980 + b'"}' + pipelined),
                                    ('a longer body than declared', 10, b'{"path":1}' + pipelined), ('the save route', 3 * 1024 * 1024, pipelined),
                                    ('a note cut in the middle', 5000, b'{"node": "' + node + b'", "body": "half')):
            with self.subTest(case=label):
                route = b'/api/edit/save' if label == 'the save route' else b'/api/note'
                answer = self.raw(b'POST ' + route + b' HTTP/1.1\r\n' + head + b'Content-Length: %d\r\n\r\n' % length + sent, wait=2 if 'cut' in label else 5)
                self.assertLessEqual(answer.count(b'HTTP/1.0 '), 1)
                self.assertNotIn(b'HTTP/1.0 200', answer)
                self.assertEqual([root['path'] for root in self.ws.snapshot()['roots']], [str(self.project)])
                self.assertEqual(self.ws.snapshot()['notes'], {})
                self.assertEqual((self.state / 'workspace.json').read_bytes(), before)


class ProtectedGuarantees(ServerFixture):
    def test_the_protected_paths_refuse_creation_editing_and_the_snapshot_of_the_cli_and_leave_reading(self):
        """SPECS section 8, by execution over HTTP and the CLI: with a folder in the list, creation inside it (also
        through a link and through `..`), editing in it and of a file below it, and `freeze` on it are refused, and
        nothing is written; opening it and reading its text stay, as declared."""
        vault = self.home / 'w' / 'vault'
        self.write(vault / 'CLAUDE.md', '# Vault\n')
        self.write(vault / 'sub' / 'CLAUDE.md', '# Sub\n')
        os.symlink(vault, self.home / 'w' / 'alias')
        with mock.patch.dict(os.environ, {protected.ENVIRONMENT: str(vault)}):
            status, snapshot = self.call('/api/open', {'path': str(vault)}, method='POST')
            self.assertEqual(status, 200)
            self.assertEqual(self.call('/api/content?path=' + str(vault / 'CLAUDE.md'))[1]['text'], '# Vault\n')
            create = {'name': 'made', 'primitives': [{'name': 'a', 'type': 'agent'}], 'relationships': []}
            for parent in (vault, vault / 'sub', self.home / 'w' / 'alias', f'{vault}/sub/..', f'{self.home}/w/alias/sub'):
                with self.subTest(create=str(parent)):
                    status, body = self.call('/api/create', {**create, 'parent': str(parent)}, method='POST')
                    self.assertEqual(status, 400, body)
                    self.assertIn('protected', body['error'].lower())
            self.assertEqual(self.call('/api/create', {**create, 'name': 'vault2', 'parent': str(self.home / 'w')}, method='POST')[0], 200)
            self.assertEqual(self.call('/api/edit/enable', {'root': str(vault)}, method='POST')[1].get('code'), 'protected')
            self.assertEqual(self.call('/api/open', {'path': str(self.home / 'w')}, method='POST')[0], 200)
            self.assertEqual(self.call('/api/close', {'path': str(vault)}, method='POST')[0], 200)
            self.assertEqual(self.call('/api/edit/enable', {'root': str(self.home / 'w')}, method='POST')[0], 200)
            for path in (vault / 'CLAUDE.md', vault / 'sub' / 'CLAUDE.md'):
                with self.subTest(edit=str(path)):
                    self.assertEqual(self.call('/api/edit/read', {'path': str(path)}, method='POST')[1].get('code'), 'protected')
                    saved = self.call('/api/edit/save', {'path': str(path), 'baseSha256': hashlib.sha256(path.read_bytes()).hexdigest(), 'text': 'x\n'}, method='POST')
                    self.assertEqual(saved[1].get('code'), 'protected')
            suite = self.base / 'suite.json'
            suite.write_text(json.dumps({'version': 1, 'entry': 'CLAUDE.md', 'scenarios': [{'id': 'a', 'required': [{'path': 'CLAUDE.md', 'startLine': 1, 'endLine': 1}]}]}))
            for root in (vault, vault / 'sub', self.home / 'w' / 'alias'):
                with self.subTest(freeze=str(root)):
                    done = subprocess.run([sys.executable, '-B', str(REPO / 'scripts' / 'aae.py'), 'freeze', '--root', str(root), '--suite', str(suite)],
                                          env=dict(os.environ), cwd=str(self.base), capture_output=True, text=True, timeout=60)
                    self.assertEqual(done.returncode, 2, done.stdout[:300])
                    self.assertNotIn('Vault', done.stdout)
                    self.assertNotIn('contentHash', done.stdout)
        self.assertEqual(sorted(path.name for path in vault.rglob('*')), ['CLAUDE.md', 'CLAUDE.md', 'sub'])
        self.assertEqual(((vault / 'CLAUDE.md').read_text(), (vault / 'sub' / 'CLAUDE.md').read_text()), ('# Vault\n', '# Sub\n'))


class CliGuarantees(Home):
    def run_cli(self, *arguments):
        return subprocess.run([sys.executable, '-B', str(REPO / 'scripts' / 'aae.py'), *map(str, arguments)], env=self.subprocess_env(),
                              cwd=str(self.base), capture_output=True, text=True, timeout=120)

    def tree(self):
        found = {}
        for folder, folders, files in os.walk(self.base):
            for name in folders + files:
                path = os.path.join(folder, name)
                info = os.lstat(path)
                found[path] = (info.st_mtime_ns, info.st_size, info.st_ino)
        return found

    def test_freeze_and_the_audit_of_a_suite_write_nothing_and_read_nothing_outside_the_roots(self):
        """`freeze` with the suite of `aae schema`, the audit of the frozen suite and `compare-audit`: nothing is
        written, and the report is the same with and without the user's files of a harness and the folder above,
        which hold a canary; a control file reached through a link is refused without its text."""
        schema = json.loads(self.run_cli('schema').stdout)
        root = self.home / 'w' / 'root'
        for name, text in schema['examples']['files'].items():
            self.write(root / name, text)
        suite = self.write(self.base / 'run' / 'suite.json', json.dumps(schema['examples']['suite']))
        outside = [self.write(self.home / '.claude' / 'CLAUDE.md', f'# {CANARY}\n'), self.write(self.home / 'w' / 'CLAUDE.md', f'# {CANARY}\n'),
                   self.write(self.home / '.claude' / 'settings.json', json.dumps({'env': {'K': CANARY}, 'hooks': {'SessionStart': [{'hooks': [{'type': 'command', 'command': CANARY}]}]}})),
                   self.write(self.home / '.codex' / 'config.toml', f'model = "{CANARY}"\n')]
        before = self.tree()
        frozen = self.run_cli('freeze', '--root', root, '--suite', suite)
        self.assertEqual((frozen.returncode, json.loads(frozen.stdout)['status']), (0, 'pass'), frozen.stdout[:300])
        self.assertEqual(self.tree(), before)
        frozen_file = self.write(self.base / 'run' / 'frozen.json', frozen.stdout)
        before = self.tree()
        first = self.run_cli('audit', '--root', root, '--suite', frozen_file)
        self.assertEqual(first.returncode, 0, first.stdout[:300])
        self.assertNotIn(CANARY, first.stdout + first.stderr)
        self.assertEqual(self.tree(), before)
        report = self.write(self.base / 'run' / 'report.json', first.stdout)
        compared = self.run_cli('compare-audit', '--before', report, '--after', report)
        self.assertEqual(compared.returncode, 0, compared.stdout[:300])
        for path in outside:
            path.unlink()
        self.assertEqual(self.run_cli('audit', '--root', root, '--suite', frozen_file).stdout, first.stdout)
        secret = self.write(self.base / 'elsewhere' / 'suite.json', json.dumps(schema['examples']['suite']).replace('routine', CANARY))
        os.symlink(secret, self.base / 'run' / 'link.json')
        os.symlink(self.base / 'elsewhere', self.base / 'run' / 'folder')
        for control in (self.base / 'run' / 'link.json', self.base / 'run' / 'folder' / 'suite.json', f'{self.base}/run/folder/../elsewhere/suite.json'):
            with self.subTest(control=str(control)):
                done = self.run_cli('freeze', '--root', root, '--suite', control)
                self.assertEqual(done.returncode, 2)
                self.assertNotIn(CANARY, done.stdout + done.stderr)


if __name__ == '__main__':
    unittest.main()
