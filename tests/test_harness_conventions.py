"""Harness conventions (server/harness.py): the files Claude Code, its plugins and the AGENTS.md harnesses load
by themselves, the `@` imports outside code, the hook commands and the agent class. Disposable trees only."""
import contextlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server import audit, cli, harness
from server.scanner import extract, scan


def make(root, files, executable=()):
    for relative, text in files.items():
        (root / relative).parent.mkdir(parents=True, exist_ok=True)
        (root / relative).write_text(text, encoding='utf-8')
        os.chmod(root / relative, 0o755 if relative in executable else 0o644)
    return root


def invoke(*arguments):
    output = io.StringIO()
    with contextlib.redirect_stdout(output):
        code = cli.main([str(argument) for argument in arguments])
    return code, json.loads(output.getvalue())


def hooks(*items):
    """A settings file with one hook group per (event, matcher, command)."""
    events = {}
    for event, matcher, command in items:
        group = {'hooks': [{'type': 'command', 'command': command}]}
        if matcher:
            group['matcher'] = matcher
        events.setdefault(event, []).append(group)
    return json.dumps({'hooks': events}, indent=2) + '\n'


CLAUDE_PROJECT = {
    'CLAUDE.md': '# Project\nRead [the guide](docs/guide.md).\n',
    'CLAUDE.local.md': '# Local notes\n',
    'AGENTS.md': '# For other harnesses\n',
    '.claude/rules/style.md': '# Style\nAlways loaded.\n',
    '.claude/rules/api/routes.md': '---\npaths:\n  - "src/api/**"\n---\n# Routes\n',
    '.claude/skills/triage/SKILL.md': '---\nname: triage\n---\n[Checklist](checklist.md)\n',
    '.claude/skills/triage/checklist.md': '# Checklist\n',
    'tools/.claude/skills/lint/SKILL.md': '# Lint\n',
    '.claude/agents/team/reviewer.md': '---\nname: code-reviewer\ndescription: Reviews.\n---\n# Reviewer\n',
    '.claude/agents/memory/keeper.md': '# Keeper\n',
    '.claude/commands/deploy.md': '# Deploy\n',
    '.claude/output-styles/terse.md': '# Terse\n',
    'pkg/CLAUDE.md': '# Package\n',
    'docs/guide.md': '# Guide\n',
    'notes/loose.md': '# Loose\n',
}


class Tree(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='aae-harness-')
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)

    def tree(self, files, name='project', executable=()):
        return make(self.folder / name, files, executable)

    def audit(self, root, *arguments, code=0):
        result = invoke('audit', '--root', root, *arguments)
        self.assertEqual(result[0], code, result[1])
        return result[1]

    @staticmethod
    def starts(model, root):
        return {os.path.relpath(start['node'], root): (start['source'], start.get('harness'), start.get('rule'), start.get('loads'))
                for start in model['stats']['reachability']['starts']}

    @staticmethod
    def found(model, code, root):
        return sorted((os.path.relpath(issue['node'], root), issue.get('target')) for issue in model['issues'] if issue['code'] == code)


class TableTests(Tree):
    def test_claude_code_names_what_it_loads_always_and_on_a_trigger(self):
        root = self.tree(CLAUDE_PROJECT)
        model = scan([str(root)])
        self.assertEqual(self.starts(model, root), {
            'AGENTS.md': ('convention', 'agents-md', 'instructions', 'always'),
            'CLAUDE.md': ('convention', 'claude-code', 'memory', 'always'),
            'pkg/CLAUDE.md': ('convention', 'claude-code', 'nested-memory', 'trigger'),
            'CLAUDE.local.md': ('convention', 'claude-code', 'local-memory', 'always'),
            '.claude/rules/style.md': ('convention', 'claude-code', 'rules', 'always'),
            '.claude/rules/api/routes.md': ('convention', 'claude-code', 'path-rules', 'trigger'),
            '.claude/skills/triage/SKILL.md': ('convention', 'claude-code', 'skills', 'trigger'),
            'tools/.claude/skills/lint/SKILL.md': ('convention', 'claude-code', 'skills', 'trigger'),
            '.claude/agents/team/reviewer.md': ('convention', 'claude-code', 'agents', 'trigger'),
            '.claude/agents/memory/keeper.md': ('convention', 'claude-code', 'agents', 'trigger'),
            '.claude/commands/deploy.md': ('convention', 'claude-code', 'commands', 'trigger'),
            '.claude/output-styles/terse.md': ('convention', 'claude-code', 'output-styles', 'trigger'),
        })
        kinds = {os.path.relpath(node['id'], root): node['kind'] for node in model['nodes']}
        # A sub-agent in a folder called memory is an agent, not memory; it is a logical object by its `name:`.
        self.assertEqual((kinds['.claude/agents/memory/keeper.md'], kinds['.claude/agents/team/reviewer.md']), ('agent', 'agent'))
        self.assertEqual(sorted((item['type'], item['name']) for item in model['objects'] if item['type'] == 'agent'),
                         [('agent', 'code-reviewer'), ('agent', 'keeper')])
        # Only the file nothing loads nor references is a candidate; the skill's support file has a path from it.
        self.assertEqual(self.found(model, 'unreachable', root), [('notes/loose.md', None)])
        self.assertEqual({(item['harness'], os.path.relpath(item['base'], root)) for item in model['stats']['conventions']['detected']},
                         {('claude-code', '.'), ('agents-md', '.')})
        # Conventions are not the declared scope: no pattern, no hash, no unused pattern.
        self.assertEqual(model['scope'], {'source': None, 'patterns': []})
        report = self.audit(root)
        self.assertIsNone(report['scopeHash'])
        self.assertNotIn('scope-unused-pattern', [finding['code'] for finding in report['findings']])

    def test_a_declared_entry_that_a_table_also_names_keeps_counting_as_declared(self):
        root = self.tree(CLAUDE_PROJECT)
        scope = self.folder / 'scope.json'
        scope.write_text(json.dumps({'version': 1, 'entries': ['CLAUDE.local.md', '.claude/rules/*.md']}), encoding='utf-8')
        report = self.audit(root, '--scope', scope)
        starts = {start['path']: start for start in report['metrics']['reachability']['starts']}
        self.assertEqual((starts['CLAUDE.local.md']['source'], starts['CLAUDE.local.md']['rule'], starts['CLAUDE.local.md']['declared']),
                         ('convention', 'local-memory', 'declared-entry'))
        mass = report['metrics']['mass']
        self.assertEqual(sorted((item['path'], item['source']) for item in mass['entries']),
                         [('.claude/rules/style.md', 'declared-entry'), ('AGENTS.md', 'convention'), ('CLAUDE.local.md', 'declared-entry'),
                          ('CLAUDE.md', 'convention'), ('pkg/CLAUDE.md', 'convention')])
        self.assertEqual(mass['alwaysLoaded']['basis'], 'root-level-entries+declared-entries')
        self.assertEqual([(item['pattern'], item['files']) for item in report['scope']['patterns']],
                         [('CLAUDE.local.md', 1), ('.claude/rules/*.md', 1)])
        self.assertIsNotNone(report['scopeHash'])

    def test_the_agents_md_of_a_claude_code_project_is_read_only_without_its_memory(self):
        root = self.tree({'AGENTS.md': '# Shared\n', '.claude/commands/run.md': '# Run\n'})
        model = scan([str(root)])
        self.assertEqual(self.starts(model, root)['AGENTS.md'], ('convention', 'agents-md', 'instructions', 'always'))
        always = harness.always_loaded(model)
        self.assertEqual([(os.path.relpath(item['node'], root), item['source'], item.get('rule')) for item in always['claude-code']['files']],
                         [('AGENTS.md', 'convention', 'agents-md')])
        (root / 'CLAUDE.local.md').write_text('# Mine\n', encoding='utf-8')
        always = harness.always_loaded(scan([str(root)]))
        self.assertEqual([os.path.relpath(item['node'], root) for item in always['claude-code']['files']], ['CLAUDE.local.md'])

    def test_agents_md_names_its_nested_files_and_skills(self):
        root = self.tree({'AGENTS.md': '# Root\n', 'services/api/AGENTS.md': '# Api\n', '.agents/skills/release/SKILL.md': '# Release\n',
                          'notes/scratch.md': '# Scratch\n'})
        model = scan([str(root)])
        self.assertEqual(self.starts(model, root), {
            'AGENTS.md': ('convention', 'agents-md', 'instructions', 'always'),
            'services/api/AGENTS.md': ('convention', 'agents-md', 'nested-instructions', 'trigger'),
            '.agents/skills/release/SKILL.md': ('convention', 'agents-md', 'skills', 'trigger')})
        self.assertEqual(self.found(model, 'unreachable', root), [('notes/scratch.md', None)])

    def test_a_rule_whose_frontmatter_was_not_read_counts_as_always_and_leaves_the_sum_incomplete(self):
        root = self.tree({'CLAUDE.md': '# Project\n', '.claude/rules/huge.md': '---\npaths: ["x/**"]\n---\n' + 'x' * 2_000_000})
        model = scan([str(root)])
        self.assertEqual(self.starts(model, root)['.claude/rules/huge.md'][2:], ('rules', 'always'))
        report = self.audit(root, code=3)  # the size limit leaves the reading inconclusive
        always = report['metrics']['mass']['alwaysLoaded']['byHarness']['claude-code']
        self.assertEqual(always.get('complete'), False)
        rules = report['conventions']['rules']
        self.assertEqual([rule['unread'] for rule in rules if rule['rule'] == 'rules'], [['.claude/rules/huge.md']])

    def test_the_rules_match_by_pattern_and_condition(self):
        rules = harness.Rules('claude-code')
        self.assertEqual(rules.match('.claude/rules/a.md', paths=False), ('rules', 'always', '.claude/rules/**/*.md'))
        self.assertEqual(rules.match('.claude/rules/a/b.md', paths=True), ('path-rules', 'trigger', '.claude/rules/**/*.md'))
        self.assertEqual(rules.match('AGENTS.md', claude_memory=False)[:2], ('agents-md', 'always'))
        self.assertIsNone(rules.match('AGENTS.md', claude_memory=True))
        self.assertIsNone(rules.match('.claude/agents.md'))
        self.assertIsNone(rules.match('.claude/output-styles/deep/x.md'))
        self.assertEqual(harness.table('claude-code'), 'claude-code@1')
        self.assertRegex(harness.signature(), '^[0-9a-f]{64}$')


class PluginTests(Tree):
    PLUGIN = {
        '.claude-plugin/plugin.json': json.dumps({'name': 'qa', 'commands': './commands/', 'agents': ['./agents/', './extra/auditor.md'],
                                                  'hooks': './hooks/hooks.json', 'mcpServers': './.mcp.json'}, indent=2) + '\n',
        'skills/review/SKILL.md': '# Review\n',
        'agents/checker.md': '---\nname: checker\n---\n# Checker\n',
        'extra/auditor.md': '# Auditor\n',
        'commands/run.md': '# Run\n',
        'hooks/hooks.json': hooks(('PostToolUse', 'Write', '${CLAUDE_PLUGIN_ROOT}/scripts/check.sh')),
        'scripts/check.sh': '#!/bin/sh\n',
        '.mcp.json': '{}\n',
        'README.md': '# For people\n',
    }

    def test_a_plugin_starts_its_files_resolves_its_paths_from_its_root_and_has_an_entry(self):
        for prefix in ('', 'plugins/qa/'):
            with self.subTest(prefix=prefix or 'at the root'):
                root = self.tree({prefix + path: text for path, text in self.PLUGIN.items()}, name=f'p{len(prefix)}', executable={prefix + 'scripts/check.sh'})
                model = scan([str(root)])
                self.assertEqual({path: value[1:3] for path, value in self.starts(model, root).items()}, {
                    prefix + 'skills/review/SKILL.md': ('claude-plugin', 'skills'),
                    prefix + 'agents/checker.md': ('claude-plugin', 'agents'),
                    prefix + 'extra/auditor.md': ('claude-plugin', 'agents'),
                    prefix + 'commands/run.md': ('claude-plugin', 'commands')})
                codes = [issue['code'] for issue in model['issues']]
                self.assertNotIn('no-entry', codes)
                self.assertNotIn('root-dot-resolved', [finding['code'] for finding in self.audit(root)['findings']])
                manifest = [(edge['raw'], os.path.relpath(edge['target'], root), edge['resolvedBy']) for edge in model['edges']
                            if edge['source'].endswith('plugin.json')]
                self.assertEqual(sorted(manifest), sorted([('./commands/', prefix + 'commands', 'file'), ('./agents/', prefix + 'agents', 'file'),
                                                           ('./extra/auditor.md', prefix + 'extra/auditor.md', 'file'),
                                                           ('./hooks/hooks.json', prefix + 'hooks/hooks.json', 'file'),
                                                           ('./.mcp.json', prefix + '.mcp.json', 'file')]))
                hook = [(edge['kind'], os.path.relpath(edge['target'], root)) for edge in model['edges'] if edge['source'].endswith('hooks.json')]
                self.assertEqual(hook, [('hook', prefix + 'scripts/check.sh')])
                nodes = {os.path.relpath(node['id'], root): node for node in model['nodes']}
                self.assertEqual((nodes[prefix + 'agents/checker.md']['kind'], nodes[prefix + 'extra/auditor.md']['kind']), ('agent', 'agent'))
                self.assertEqual(sorted((item['type'], item['name']) for item in model['objects']),
                                 [('agent', 'auditor'), ('agent', 'checker'), ('skill', 'Review')])
                # Without the tables, the reading of before: no start, and no entry point.
                plain = scan([str(root)], conventions=False)
                self.assertIsNone(plain['stats']['reachability'])
                self.assertIn('no-entry', [issue['code'] for issue in plain['issues']])


class ImportTests(Tree):
    def test_import_only_outside_code_and_the_token_ends_after_the_extension(self):
        text = ('Prose @docs/a.md and `cat @docs/b.md` and `@AGENTS.md`.\n'
                'Not imports: @x/y.mdx, npx -y @pkg.md@latest, @c.md-old\n'
                '```text\n@docs/fenced.md\n```\n'
                '~~~\n@docs/tilde.md\n~~~\n')
        found = sorted((raw, syntax, fence or '') for raw, syntax, _, _, fence, _ in extract(text, '.md'))
        self.assertEqual(found, [('AGENTS.md', 'path', ''), ('docs/a.md', 'import', ''), ('docs/b.md', 'path', ''),
                                 ('docs/fenced.md', 'path', 'other'), ('docs/tilde.md', 'path', 'shell')])

    def test_always_loaded_by_claude_code_follows_the_imports_up_to_four_hops(self):
        chain = {f'docs/h{index}.md': f'# H{index}\n@h{index + 1}.md\n' for index in range(1, 6)}
        root = self.tree({'CLAUDE.md': '# Root\n@docs/h1.md\n`@docs/inline.md`\n@missing.md\n', 'CLAUDE.local.md': '# Local\n',
                          'sub/CLAUDE.md': '# Nested, on a trigger\n@../docs/other.md\n', 'docs/inline.md': '# Inline\n',
                          'docs/other.md': '# Other\n', 'docs/h6.md': '# H6\n', **chain})
        report = self.audit(root)
        claude = report['metrics']['mass']['alwaysLoaded']['byHarness']['claude-code']
        size = lambda path: os.path.getsize(root / path)
        files = [(item['path'], item['source'], item.get('rule') or item.get('via')) for item in claude['files']]
        self.assertEqual(files, [('CLAUDE.md', 'convention', 'memory'), ('CLAUDE.local.md', 'convention', 'local-memory'),
                                 ('docs/h1.md', 'import', 'CLAUDE.md'), ('docs/h2.md', 'import', 'docs/h1.md'),
                                 ('docs/h3.md', 'import', 'docs/h2.md'), ('docs/h4.md', 'import', 'docs/h3.md')])
        self.assertEqual(claude['bytes'], sum(size(path) for path, _, _ in files))
        self.assertNotIn('complete', claude)  # a missing import is left out, as the harness leaves it
        # The neutral number stays the root-level entry.
        self.assertEqual(report['metrics']['mass']['alwaysLoaded']['bytes'], size('CLAUDE.md'))
        (root / 'CLAUDE.md').write_text('# Root\n@../outside.md\n', encoding='utf-8')
        (self.folder / 'outside.md').write_text('# Outside\n', encoding='utf-8')
        claude = self.audit(root)['metrics']['mass']['alwaysLoaded']['byHarness']['claude-code']
        self.assertEqual(claude.get('complete'), False)


class HookTests(Tree):
    SHARED = hooks(('PreToolUse', 'Bash', 'python3 .claude/hooks/guard.py'),
                   ('PreToolUse', 'Write', '"$CLAUDE_PROJECT_DIR"/.claude/hooks/quoted.py'),
                   ('PreToolUse', 'Edit', '${CLAUDE_PROJECT_DIR}/.claude/hooks/braced.sh'),
                   ('PostToolUse', None, 'bash ./scripts/noexec-through-bash.sh && echo done'),
                   ('PostToolUse', 'Bash', '/usr/local/bin/abs-hook.sh --strict'),
                   ('PostToolUse', 'Read', 'python3 .claude/hooks/missing.py'),
                   ('PostToolUse', 'Glob', '.claude/hooks/noexec.sh'),
                   ('PostToolUse', 'Grep', '"$CLAUDE_PROJECT_DIR"/.claude/hooks/gone.sh'),
                   ('Stop', None, 'prettier --write .'),
                   ('Stop', None, "python3 -c 'import a/b.py'"),
                   ('Stop', None, '$HOME/bin/tool.sh'),
                   ('Stop', None, '${CLAUDE_PLUGIN_ROOT}/x.sh'),
                   ('Stop', None, 'echo "unclosed'),
                   ('SessionStart', None, './scripts/start.sh'))
    FILES = {'CLAUDE.md': '# Project\n', '.claude/settings.json': SHARED,
             '.claude/settings.local.json': hooks(('PreToolUse', 'Bash', 'python3 .claude/hooks/guard.py'),
                                                  ('PreToolUse', 'Bash', 'python3 .claude/hooks/local-only.py')),
             '.claude/hooks/guard.py': '', '.claude/hooks/quoted.py': '', '.claude/hooks/braced.sh': '', '.claude/hooks/noexec.sh': '',
             '.claude/hooks/local-only.py': '', 'scripts/noexec-through-bash.sh': '', 'scripts/start.sh': ''}

    def test_each_hook_command_names_its_script_from_the_project_folder(self):
        root = self.tree(self.FILES, executable={'.claude/hooks/quoted.py', '.claude/hooks/braced.sh', 'scripts/start.sh'})
        model = scan([str(root)])
        relations = sorted((os.path.relpath(edge['source'], root), edge['raw'], os.path.relpath(edge['target'], root)) for edge in model['edges'] if edge['kind'] == 'hook')
        self.assertEqual(relations, sorted([
            ('.claude/settings.json', '.claude/hooks/guard.py', '.claude/hooks/guard.py'),
            ('.claude/settings.json', '$CLAUDE_PROJECT_DIR/.claude/hooks/quoted.py', '.claude/hooks/quoted.py'),
            ('.claude/settings.json', '${CLAUDE_PROJECT_DIR}/.claude/hooks/braced.sh', '.claude/hooks/braced.sh'),
            ('.claude/settings.json', './scripts/noexec-through-bash.sh', 'scripts/noexec-through-bash.sh'),
            ('.claude/settings.json', '/usr/local/bin/abs-hook.sh', os.path.relpath('/usr/local/bin/abs-hook.sh', root)),
            ('.claude/settings.json', '.claude/hooks/missing.py', '.claude/hooks/missing.py'),
            ('.claude/settings.json', '.claude/hooks/noexec.sh', '.claude/hooks/noexec.sh'),
            ('.claude/settings.json', '$CLAUDE_PROJECT_DIR/.claude/hooks/gone.sh', '.claude/hooks/gone.sh'),
            ('.claude/settings.json', './scripts/start.sh', 'scripts/start.sh'),
            ('.claude/settings.local.json', '.claude/hooks/guard.py', '.claude/hooks/guard.py'),
            ('.claude/settings.local.json', '.claude/hooks/local-only.py', '.claude/hooks/local-only.py')]))
        guard = next(edge for edge in model['edges'] if edge['kind'] == 'hook' and edge['raw'] == '.claude/hooks/guard.py')
        self.assertEqual(guard['evidence'], 'PreToolUse[Bash]: python3 .claude/hooks/guard.py')
        self.assertEqual(self.found(model, 'broken', root), [('.claude/settings.json', '$CLAUDE_PROJECT_DIR/.claude/hooks/gone.sh'),
                                                             ('.claude/settings.json', '.claude/hooks/missing.py')])
        self.assertTrue(all(issue.get('syntax') == 'hook' for issue in model['issues'] if issue['code'] == 'broken'))
        # Called directly without the execute bit; through `bash`, the bit does not matter.
        self.assertEqual(self.found(model, 'hook-not-executable', root), [('.claude/settings.json', '.claude/hooks/noexec.sh')])
        self.assertEqual(self.found(model, 'hook-local-only', root), [('.claude/settings.local.json', 'python3 .claude/hooks/local-only.py')])
        self.assertEqual(self.found(model, 'hook-external', root), [('.claude/settings.json', '/usr/local/bin/abs-hook.sh')])
        # No relation of the prose pass on a hook line: no marker `/.claude/...` at the root of the filesystem.
        self.assertFalse([edge for edge in model['edges'] if edge['source'].endswith('settings.json') and edge['kind'] != 'hook'])
        self.assertEqual((model['stats']['ignored']['variable'], model['stats']['ignored']['shell']), (2, 1))
        report = self.audit(root)
        severities = {finding['code']: finding['severity'] for finding in report['findings']}
        self.assertEqual((severities['hook-not-executable'], severities['hook-local-only'], severities['hook-external']), ('warning', 'info', 'info'))

    def test_the_target_of_a_command(self):
        cases = [('python3 a.py', ('target', 'a.py', '/p/a.py', False)), ('./run.sh --x', ('target', './run.sh', '/p/run.sh', True)),
                 ('npx tsx scripts/x.ts>out.log', ('target', 'scripts/x.ts', '/p/scripts/x.ts', False)),
                 ('jq -r .x | ./a.sh', ('none', None, None, False)), ('node -e "require(\'a/b.js\')"', ('none', None, None, False)),
                 ('${CLAUDE_PLUGIN_ROOT}/s.sh', ('target', '${CLAUDE_PLUGIN_ROOT}/s.sh', '/plug/s.sh', True))]
        for command, expected in cases:
            with self.subTest(command=command):
                self.assertEqual(harness.hook_target(command, '/p', '/plug'), expected)
        self.assertEqual(harness.hook_target('${CLAUDE_PLUGIN_ROOT}/s.sh', '/p')[0], 'variable')


class ReportTests(Tree):
    def test_the_report_names_the_tables_and_compare_audit_sees_a_change_of_them(self):
        root = self.tree(CLAUDE_PROJECT)
        report = self.audit(root)
        self.assertEqual(report['conventions']['tables'], ['agents-md@1', 'claude-code@1', 'claude-plugin@1'])
        skills = next(rule for rule in report['conventions']['rules'] if rule['rule'] == 'skills')
        self.assertEqual((skills['patterns'], skills['files'], skills['paths']),
                         (['**/.claude/skills/*/SKILL.md'], 2, ['.claude/skills/triage/SKILL.md', 'tools/.claude/skills/lint/SKILL.md']))
        # --summary cuts the lists that grow with the tree: the rules, the files of a rule, the files per harness.
        summary = self.audit(root, '--summary', '--top', '2')
        conventions = summary['conventions']
        self.assertEqual(([rule['rule'] for rule in conventions['rules']], conventions['rulesTotal'], conventions['detectedTotal']),
                         (['instructions', 'memory'], len(report['conventions']['rules']), 2))
        claude = summary['metrics']['mass']['alwaysLoaded']['byHarness']['claude-code']
        self.assertEqual((len(claude['files']), claude['filesTotal'], claude['bytes']),
                         (2, 3, report['metrics']['mass']['alwaysLoaded']['byHarness']['claude-code']['bytes']))
        rules = self.tree({'.claude/rules/a.md': '# A\n', '.claude/rules/b.md': '# B\n'}, name='rules-only')
        only = self.audit(rules, '--summary', '--top', '1')
        self.assertNotIn('no-entry', only['summary']['byCode'])  # a root with only `.claude/` has starting points
        (rule,) = only['conventions']['rules']
        self.assertEqual((rule['rule'], rule['files'], rule['paths'], rule['pathsTotal']), ('rules', 2, ['.claude/rules/a.md'], 2))
        plain = self.audit(root, '--no-conventions')
        self.assertEqual((plain['conventions'], plain['conventionsHash']), ({'enabled': False}, None))
        self.assertNotIn('byHarness', plain['metrics']['mass']['alwaysLoaded'])
        self.assertEqual({start.get('harness') for start in plain['metrics']['reachability']['starts']}, {None})
        files = []
        for name, value in (('with.json', report), ('without.json', plain)):
            files.append(self.folder / name)
            files[-1].write_text(json.dumps(value), encoding='utf-8')
        code, comparison = invoke('compare-audit', '--before', files[1], '--after', files[0])
        context = [finding for finding in comparison['findings'] if finding['code'] == audit.CONTEXT_CODE]
        self.assertEqual([finding['differs'] for finding in context], [['conventionsHash']])
        self.assertIn('Different harness conventions', context[0]['message'])
        # The unreachable of before resolve by the context, not by a revision.
        self.assertTrue(comparison['resolved'])
        code, same = invoke('compare-audit', '--before', files[0], '--after', files[0])
        self.assertEqual((code, same['findings']), (0, []))


if __name__ == '__main__':
    unittest.main()
