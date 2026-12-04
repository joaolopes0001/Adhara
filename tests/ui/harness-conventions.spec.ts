import { expect, test } from '@playwright/test';
import { chmodSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeAllProjects, enterProject, sessionHeaders, writeTree } from './helpers';

// What a harness loads by itself: the Agents class, the label of a convention start in the inspector and
// a hook of the Claude Code settings as a relation to its script, with the observation of a script called
// directly without the execute bit.
function fixture() {
  const base = mkdtempSync(join(tmpdir(), 'aae-harness-'));
  const hooks = {
    hooks: {
      PreToolUse: [
        {
          matcher: 'Bash',
          hooks: [
            { type: 'command', command: 'python3 .claude/hooks/guarda.py' },
            { type: 'command', command: '.claude/hooks/sem-bit.sh' },
          ],
        },
      ],
    },
  };
  writeTree(base, {
    'loja/CLAUDE.md': '# Loja\n',
    'loja/.claude/agents/revisor.md': '---\nname: revisor\n---\n# Revisor\n',
    'loja/.claude/settings.json': JSON.stringify(hooks, null, 2) + '\n',
    'loja/.claude/hooks/guarda.py': 'print()\n',
    'loja/.claude/hooks/sem-bit.sh': '#!/bin/sh\n',
  });
  chmodSync(join(base, 'loja/.claude/hooks/sem-bit.sh'), 0o644);
  return join(base, 'loja');
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('aae-layout'))
      localStorage.setItem(
        'aae-layout',
        JSON.stringify({ inspector: true, bottom: false, bottomHeight: 300 }),
      );
  });
});

test('harness conventions: the Agents class, the convention label in the inspector and a hook as a relation', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const root = fixture();
  const headers = await sessionHeaders(page);
  await closeAllProjects(page, headers);
  expect((await page.request.post('/api/open', { headers, data: { path: root } })).status()).toBe(
    200,
  );
  await page.goto('/');
  await enterProject(page, 'loja');
  const explorer = page.locator('.explorer');
  const classes = explorer.getByRole('combobox', { name: 'Classe dos arquivos' });
  await expect(classes.locator('option')).toHaveText([
    'Todos · 5',
    'Instruções · 1',
    'Memória · 0',
    'Skills · 0',
    'Agentes · 1',
    'Manifestos · 0',
    'Outros · 3',
  ]);
  const files = explorer.locator('.tree-file-row .tree-item');

  // A sub-agent: its own class, an object, and the label of the convention that loads it on a trigger.
  await classes.selectOption('agent');
  await expect(files).toHaveText(['revisor.md']);
  await expect(
    explorer
      .getByTitle(join(root, '.claude/agents/revisor.md'), { exact: true })
      .locator('.file-class'),
  ).toHaveAttribute('title', 'Agente');
  await files.first().click();
  await expect(page.locator('.inspector h2')).toHaveText('revisor.md');
  const label = page.locator('.inspector .convention-start');
  // The words of the Summary's Loaded tab: the harness, then when it loads the file.
  await expect(label).toHaveText('Carregado pelo Claude Code · sob demanda');
  await page
    .locator('.inspector')
    .screenshot({ path: test.info().outputPath('agent-inspector.png') });
  await expect(label).toHaveAttribute(
    'title',
    'Carregado quando invocado ou quando um arquivo que ele cobre é lido',
  );
  await page.getByRole('button', { name: 'Relações', exact: true }).click();
  await expect(page.locator('.inspector .logical-object')).toHaveText('revisorAgente');

  // The memory loaded at the start of every session.
  await classes.selectOption('entry');
  await files.first().click();
  await expect(page.locator('.inspector h2')).toHaveText('CLAUDE.md');
  await expect(label).toHaveText('Carregado pelo Claude Code · sempre');
  await expect(label).toHaveAttribute('title', 'Carregado no início de toda sessão');

  // The settings: one relation of type Hook per script, and the script without the execute bit.
  await classes.selectOption('other');
  await expect(files).toHaveText(['guarda.py', 'sem-bit.sh', 'settings.json']);
  await files.last().click();
  await expect(page.locator('.inspector h2')).toHaveText('settings.json');
  await expect(label).toHaveCount(0);
  await expect(
    page.locator('.inspector .observation-group-head strong', {
      hasText: 'Script de hook sem permissão de execução',
    }),
  ).toHaveCount(1);
  await page.getByRole('button', { name: 'Relações', exact: true }).click();
  const outgoing = page.locator('.inspector .relation-list').first();
  for (const name of ['guarda.py', 'sem-bit.sh'])
    await expect(
      outgoing.locator('.relation-row', { hasText: name }).locator('.relation-evidence'),
    ).toHaveAttribute('aria-label', /^Evidência: Hook na linha \d+$/);
  await page
    .locator('.inspector')
    .screenshot({ path: test.info().outputPath('hook-relations.png') });
  expect(errors).toEqual([]);
  await closeAllProjects(page, headers);
});
