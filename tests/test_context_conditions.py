"""The unknown conditions of a session (server/context.py): each with its sentence, worded by the Portuguese pack.

A line whose condition is unknown depends on something the app does not see, in this project and for this file; the
interface shows the condition's sentence. Its sources: the conditions of the tables, those `resolve` adds (an import
outside the folder, the memory of another session, a topic past a cut), a notice of `unknown` that names the file, and
a note of the table that leaves a kind of file unknown (harness.NOTE_RULES). Each code has one sentence
(`context.UNSURE`), and the server block of the pack has its Portuguese. Also here: where a file whose load no source
gives stands, and what it does to the documented files of its name.
"""
import json

from tests import server_pack
from tests.context_model import Tree, context
from texts import spelled

import harness

FRONTMATTER = '---\nname: s\ndescription: Does s\n---\nbody\n'
# The codes a condition of a table has, whose state the scan alone decides: never unknown.
DECIDED = {'no-claude-memory-here', 'one-per-folder', 'not-system', 'above-repository', 'no-repository'}
# The codes of `unknown` whose paths can be a file with a line (the others name a folder, or nothing).
ON_A_FILE = {'hook-output', 'above-unread', 'codex-config-unparsed', 'external-refused'}


class Sentences(Tree):
    def setUp(self):
        super().setUp()
        self.top = self.folder(self.work / 'loja', git=True)
        web = self.top / 'web'
        files = {
            self.top / 'AGENTS.md': 'A\n',
            self.top / '.claude/skills/s/SKILL.md': FRONTMATTER,
            self.top / '.claude/settings.json': ('{"claudeMdExcludes": ["{a,b}/CLAUDE.md"], "hooks": {"UserPromptSubmit": '
                                                 '[{"hooks": [{"type": "command", "command": "date"}]}]}}'),
            self.top / '.cursor/rules/bare.mdc': 'no frontmatter\n',
            self.top / '.cursor/hooks.json': '{}',
            self.top / '.agents/rules/manual.md': '---\ntrigger: manual\n---\nbody\n',
            self.top / 'docs/x.md': 'X\n',
            web / 'CLAUDE.md': 'W\n@../docs/x.md\n',
            web / '.cursor/rules/x.mdc': '---\nalwaysApply: true\n---\nbody\n',
            web / '.agents/skills/k/SKILL.md': FRONTMATTER,
            self.home / 'AGENTS.md': 'H\n',
            self.home / '.codex/config.toml': 'projects = [\n',
            self.home / '.gemini/config/AGENTS.md': 'G\n',
            self.home / '.gemini/antigravity-cli/settings.json': '{}',
        }
        for path, text in files.items():
            self.write(path, text)
        self.model_ = self.model(self.top)

    def answers(self):
        for name in context.HARNESSES:
            for cwd in (self.top, self.top / 'web'):
                yield name, cwd, self.resolve(cwd, self.top, name=name, model=self.model_)

    def test_each_code_an_unknown_condition_may_carry_has_one_sentence(self):
        codes = {code for name in context.HARNESSES for rule in harness.TABLES[name]['rules'] for code in rule['condition']}
        added = {'import-approval', 'memory-location', 'cited-within-cut', 'hook-matcher', 'import-excluded'}
        self.assertEqual(set(context.UNSURE), (codes - DECIDED) | added | context.MAYBE | set(harness.NOTE_RULES) | ON_A_FILE)
        self.assertEqual(context.MAYBE, {'above-undocumented', 'below-undocumented', 'cursor-rule-type', 'outside-repository-root'})
        block = server_pack.block()
        self.assertEqual(sorted(phrase for phrase in context.UNSURE.values() if phrase not in block), [])

    def test_a_note_names_rules_of_its_own_table(self):
        for note, rules in harness.NOTE_RULES.items():
            tables = [table for table in harness.TABLES.values() if note in table['notes']]
            self.assertEqual(len(tables), 1, note)
            own = {rule['id']: rule for rule in tables[0]['rules']}
            for rule, patterns in rules.items():
                self.assertIn(rule, own, note)
                self.assertLessEqual(set(patterns or ()), set(own[rule]['patterns']), note)

    def test_every_unknown_condition_has_its_sentence_and_the_pack_has_its_portuguese(self):
        block, seen = server_pack.block(), set()
        for name, cwd, result in self.answers():
            for section in context.SECTIONS:
                for entry in result[section]:
                    for item in entry.get('conditions', ()):
                        where = (name, str(cwd), entry['path'], item['code'])
                        if item['state'] != 'unknown':
                            self.assertNotIn('message', item, where)
                            continue
                        seen.add(item['code'])
                        self.assertEqual(item['message'], context.UNSURE[item['code']], where)
                        self.assertIn(item['message'].phrase, block, where)
                        self.assertEqual(server_pack.portuguese(item['message']), block[item['message'].phrase], where)
        # The tree reaches the conditions of every source: of a table, added by `resolve`, of a notice, of a note.
        self.assertLessEqual({'not-excluded', 'not-untrusted', 'workspace-trusted', 'third-party-configs', 'app-only', 'cli-only',
                              'folder-scope', 'import-approval', 'above-undocumented', 'below-undocumented', 'cursor-rule-type',
                              'hook-output', 'above-unread', 'codex-config-unparsed', 'antigravity-ide'}, seen)

    def test_the_api_sends_the_sentence_of_a_condition_as_its_own_phrase(self):
        result = spelled(self.resolve(self.top, name='cursor', model=self.model_))
        hooks, = (entry for entry in result['config'] if entry['path'] == str(self.top / '.cursor/hooks.json'))
        self.assertEqual(hooks['conditions'], [{'code': 'workspace-trusted', 'state': 'unknown', 'message': 'Only if the workspace is trusted.'}])

    def test_a_notice_about_a_file_marks_its_line(self):
        result = self.resolve(self.top, name='claude-code', model=self.model_)
        settings = self.by_path(result, self.top / '.claude/settings.json')['config']
        self.assertIn({'code': 'hook-output', 'state': 'unknown', 'message': context.UNSURE['hook-output']}, settings['conditions'])
        unread = self.by_path(result, self.home / 'AGENTS.md')['start']
        self.assertEqual(unread['bytes'], None)
        self.assertIn('above-unread', [item['code'] for item in unread['conditions']])
        # Every file a notice names is a line; the notices stay in `unknown`.
        lines = {entry['path'] for section in context.SECTIONS for entry in result[section]}
        for notice in result['unknown']:
            self.assertLessEqual(set(notice.get('paths') or ()), lines, notice['code'])
        self.assertEqual({notice['code'] for notice in result['unknown']}, {'hook-output', 'above-unread'})

    def test_a_note_about_a_kind_of_file_is_a_condition_of_its_lines_only_when_they_come_in(self):
        # An option of the session that is on by default holds alike for any project: a note only.
        claude = self.resolve(self.top, name='claude-code', model=self.model_)
        agents = self.by_path(claude, self.top / 'AGENTS.md')['start']
        self.assertEqual([item['code'] for item in agents['conditions']], ['claude-fallback', 'not-excluded'])
        skill = self.by_path(claude, self.top / '.claude/skills/s/SKILL.md')['description']
        self.assertEqual([item['code'] for item in skill['conditions']], ['model-invocable'])
        self.assertLessEqual({'skill-tool', 'agents-md-plugin'}, {note['code'] for note in claude['notes']})
        cursor = self.resolve(self.top / 'web', self.top, name='cursor', model=self.model_)
        self.assertNotIn('conditions', self.by_path(cursor, self.top / 'web/CLAUDE.md')['start'])
        self.assertIn('cursor-third-party', {note['code'] for note in cursor['notes']})
        # The hooks of Claude Code keep the setting as a condition of their rule.
        cursor = self.resolve(self.top, name='cursor', model=self.model_)
        hooks = self.by_path(cursor, self.top / '.claude/settings.json')['config']
        self.assertEqual([item['code'] for item in hooks['conditions']], ['third-party-configs'])
        # Antigravity's IDE names fewer global rules than the App and the CLI.
        antigravity = self.resolve(self.top, name='antigravity', model=self.model_)
        self.assertEqual([item['code'] for item in self.by_path(antigravity, self.home / '.gemini/config/AGENTS.md')['start']['conditions']],
                         ['antigravity-ide'])
        self.assertNotIn('conditions', self.by_path(antigravity, self.top / 'AGENTS.md')['start'])

    def test_the_audit_does_not_count_a_file_whose_load_no_source_gives(self):
        found = harness.always_loaded(self.model_)['cursor']
        names = {file.get('rule') or file.get('via') for file in found['files']}
        self.assertEqual(names, {'agents-md'})
        self.assertFalse(found['complete'])
        self.assertEqual(found['unknown'], ['cursor-rule-type', 'below-undocumented'])


class NoSource(Tree):
    """A file whose load no source gives: where it stands, and what it does to the files a source gives."""

    def setUp(self):
        super().setUp()
        self.top = self.folder(self.work / 'loja', git=True)

    def test_an_import_is_a_load_a_source_gives_even_of_a_file_named_by_such_a_notice(self):
        self.write(self.top / 'CLAUDE.md', 'root\n@sub/.claude/commands/x.md\n')
        self.write(self.top / 'sub/.claude/commands/x.md', 'command text\n')
        model = self.model(self.top)
        result = self.resolve(self.top, name='claude-code', model=model)
        lines = self.by_path(result, self.top / 'sub/.claude/commands/x.md')
        self.assertEqual(lines['start']['rule'], 'import')
        self.assertNotIn('conditions', lines['start'])
        self.assertFalse(context.undocumented(lines['start']))
        # As a command, its load is the one no source gives.
        self.assertEqual([item['code'] for item in lines['description']['conditions']], ['below-undocumented'])
        self.assertEqual(result['totals']['start'], {'files': 2, 'bytes': 32 + 13, 'complete': True})
        found = harness.always_loaded(model)['claude-code']['files']
        self.assertEqual([(file.get('rule'), file.get('via')) for file in found], [('memory', None), (None, str(self.top / 'CLAUDE.md'))])

    def test_a_file_below_takes_the_section_of_the_rule_for_its_kind_in_a_folder_below(self):
        self.write(self.top / '.cursor/rules/a.mdc', '---\nalwaysApply: true\n---\nb\n')
        self.write(self.top / 'CLAUDE.md', 'root\n')
        self.write(self.top / '.claude/CLAUDE.md', 'claude\n')
        self.write(self.top / 'docs/CLAUDE.md', 'nested\n')
        self.write(self.top / 'docs/.claude/CLAUDE.md', 'nested claude\n')
        model = self.model(self.top)
        result = self.resolve(self.top, name='cursor', model=model)
        # Cursor reads a nested AGENTS.md when it reads the folder: a CLAUDE.md below, as an instructions file, too.
        for folder in ('docs/CLAUDE.md', 'docs/.claude/CLAUDE.md'):
            nested = self.by_path(result, self.top / folder)
            self.assertEqual(list(nested), ['demand'], folder)
            self.assertEqual((nested['demand']['rule'], nested['demand']['trigger']),
                             ('below-unknown', {'kind': 'folder-read', 'folder': str(self.top / 'docs')}))
            self.assertEqual(nested['demand']['grade'], 'inferred')
        # A configuration folder is of the folder that holds it: `.claude/CLAUDE.md` is read as the root's CLAUDE.md would be.
        dot = self.by_path(result, self.top / '.claude/CLAUDE.md')
        self.assertEqual(list(dot), ['start'])
        self.assertEqual([item['code'] for item in dot['start']['conditions']], ['below-undocumented'])
        self.assertEqual(result['totals']['start'], {'files': 2, 'bytes': 28 + 5, 'complete': False})
        # The audit counts the files a source gives only.
        found = harness.always_loaded(model)['cursor']
        self.assertEqual(([file['rule'] for file in found['files']], found['complete']), (['rules-always', 'claude-md'], False))

    def test_a_cursor_rule_of_unclear_type_above_or_below_keeps_its_case(self):
        cwd = self.folder(self.top / 'app')
        for folder in (self.top, cwd, cwd / 'web'):
            self.write(folder / '.cursor/rules/amb.mdc', 'no frontmatter\n')
        result = self.resolve(cwd, self.top, name='cursor')
        codes = {path: [item['code'] for item in self.by_path(result, path)['start']['conditions']]
                 for path in (self.top / '.cursor/rules/amb.mdc', cwd / '.cursor/rules/amb.mdc', cwd / 'web/.cursor/rules/amb.mdc')}
        self.assertEqual(list(codes.values()), [['cursor-rule-type', 'above-undocumented'], ['cursor-rule-type'],
                                                ['cursor-rule-type', 'below-undocumented']])
        notice, = (notice for notice in result['unknown'] if notice['code'] == 'cursor-rule-type')
        self.assertEqual(sorted(notice['paths']), sorted(map(str, codes)))

    def test_a_documented_file_that_may_lose_its_name_to_one_of_unknown_load_is_unknown(self):
        top = self.folder(self.work / 'solta')  # no repository: Claude Code's folders above are not documented
        cwd = self.folder(top / 'app')
        style = '---\nname: terse\ndescription: d\n---\nbody\n'
        agent = '---\nname: reviewer\ndescription: reviews\n---\nbody\n'
        for base in (top / '.claude', self.home / '.claude'):
            self.write(base / 'output-styles/terse.md', style)
            self.write(base / 'agents/reviewer.md', agent)
        self.write(self.home / '.claude/settings.json', json.dumps({'outputStyle': 'terse'}))
        result = self.resolve(cwd, top, name='claude-code')

        def states(path):
            entry, = self.by_path(result, path).values()
            return entry['load'], {item['code']: item['state'] for item in entry['conditions']}

        # A project file beats the user's of the same name: the one above, if read, would win.
        self.assertEqual(states(self.home / '.claude/output-styles/terse.md'), ('start', {'selected-style': 'unknown'}))
        self.assertEqual(states(top / '.claude/output-styles/terse.md'), ('start', {'selected-style': 'met', 'above-undocumented': 'unknown'}))
        self.assertEqual(states(self.home / '.claude/agents/reviewer.md'), ('description', {'has-name-description': 'met', 'unique-name': 'unknown'}))
        self.assertEqual(states(top / '.claude/agents/reviewer.md'),
                         ('description', {'has-name-description': 'met', 'unique-name': 'met', 'above-undocumented': 'unknown'}))
        # One of the working folder still wins over both.
        self.write(cwd / '.claude/output-styles/terse.md', style)
        result = self.resolve(cwd, top, name='claude-code')
        self.assertEqual(states(cwd / '.claude/output-styles/terse.md'), ('start', {'selected-style': 'met'}))
        self.assertEqual(states(top / '.claude/output-styles/terse.md'), ('never', {'selected-style': 'unmet', 'above-undocumented': 'unknown'}))
        self.assertEqual(states(self.home / '.claude/output-styles/terse.md'), ('never', {'selected-style': 'unmet'}))
