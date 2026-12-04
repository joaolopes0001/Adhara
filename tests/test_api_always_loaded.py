"""What the API adds to the model for the Summary: `alwaysLoaded`, what each harness loads always per opened
project. The reader's model and the CLI do not carry it. Disposable trees only."""
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'server'))
from scanner import scan
from workspace import Workspace


def make(root, files):
    for relative, text in files.items():
        (root / relative).parent.mkdir(parents=True, exist_ok=True)
        (root / relative).write_text(text, encoding='utf-8')
    return root


class AlwaysLoadedTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='aae-loaded-')
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)
        self.project = make(self.folder / 'project', {
            'CLAUDE.md': '# Project\n@AGENTS.md\n@docs/glossary.md\n@docs/missing.md\n',
            'CLAUDE.local.md': '# Local\n',
            'AGENTS.md': '# Agents\n',
            '.claude/rules/style.md': '# Style\n',
            '.claude/rules/billing.md': '---\npaths: billing/**\n---\n# Billing\n',
            '.claude/skills/release/SKILL.md': '# Release\n',
            'docs/glossary.md': '# Glossary\n',
            'team/CLAUDE.md': '# Team\n@notes.md\n',
            'team/notes.md': '# Notes\n',
        })
        self.workspace = Workspace(self.folder / 'state')

    def test_each_harness_lists_what_it_loads_always_with_the_rule_or_the_importing_file(self):
        model = self.workspace.open(str(self.project))
        loaded = model['alwaysLoaded']
        self.assertEqual(list(loaded), [str(self.project)])
        claude = loaded[str(self.project)]['claude-code']
        path = lambda relative: str(self.project / relative)
        self.assertEqual(claude['table'], 'claude-code@1')
        self.assertEqual(claude['files'], [
            {'node': path('CLAUDE.md'), 'source': 'convention', 'rule': 'memory'},
            {'node': path('CLAUDE.local.md'), 'source': 'convention', 'rule': 'local-memory'},
            {'node': path('.claude/rules/style.md'), 'source': 'convention', 'rule': 'rules'},
            {'node': path('AGENTS.md'), 'source': 'import', 'via': path('CLAUDE.md')},
            {'node': path('docs/glossary.md'), 'source': 'import', 'via': path('CLAUDE.md')},
        ])
        # A missing import is left out, as the harness leaves it: the sum is still complete.
        self.assertTrue(claude['complete'])
        self.assertEqual(loaded[str(self.project)]['agents-md']['files'],
                         [{'node': path('AGENTS.md'), 'source': 'convention', 'rule': 'instructions'}])
        sizes = {node['id']: node.get('bytes') for node in model['nodes']}
        self.assertEqual(sizes[path('CLAUDE.md')], os.path.getsize(self.project / 'CLAUDE.md'))

    def test_a_nested_open_project_has_its_own_entry_and_the_parent_does_not_load_its_files(self):
        self.workspace.open(str(self.project))
        model = self.workspace.open(str(self.project / 'team'))
        loaded = model['alwaysLoaded']
        self.assertEqual(sorted(loaded), sorted([str(self.project), str(self.project / 'team')]))
        team = loaded[str(self.project / 'team')]['claude-code']['files']
        self.assertEqual([(Path(item['node']).name, item['source']) for item in team],
                         [('CLAUDE.md', 'convention'), ('notes.md', 'import')])
        parent = [item['node'] for item in loaded[str(self.project)]['claude-code']['files']]
        self.assertNotIn(str(self.project / 'team' / 'CLAUDE.md'), parent)
        self.assertNotIn('agents-md', loaded[str(self.project / 'team')])

    def test_the_field_is_computed_once_per_reading(self):
        self.workspace.open(str(self.project))
        first = self.workspace.snapshot()['alwaysLoaded']
        self.assertIs(self.workspace.snapshot()['alwaysLoaded'], first)
        self.assertIsNot(self.workspace.refresh()['alwaysLoaded'], first)

    def test_a_project_without_harness_files_has_no_entry(self):
        plain = make(self.folder / 'plain', {'README.md': '# Plain\n'})
        self.assertEqual(self.workspace.open(str(plain))['alwaysLoaded'], {})

    def test_the_reader_model_does_not_carry_it(self):
        self.assertNotIn('alwaysLoaded', scan([str(self.project)]))


if __name__ == '__main__':
    unittest.main()
