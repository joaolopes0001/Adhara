import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';
import { mkdtempSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sessionHeaders, showFileMap } from './helpers';
import { runMoreAction, runProjectsAction } from './more-menu';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('aae-layout'))
      localStorage.setItem('aae-layout', JSON.stringify({ inspector: true, bottom: false }));
  });
});

test('a folder with its own entry opens in the same view; Abrir ao lado gives it a view beside, with paths, history and compact navigation', async ({
  page,
}) => {
  const base = mkdtempSync(join(tmpdir(), 'aae-scopes-'));
  const root = join(base, 'parent');
  const child = join(root, 'research');
  mkdirSync(join(child, 'notes'), { recursive: true });
  writeFileSync(join(root, 'AGENTS.md'), '# Parent\n[Child context](research/context.md)\n');
  writeFileSync(join(child, 'CLAUDE.md'), '# Child\n[Context](context.md)\n');
  writeFileSync(join(child, 'context.md'), '# Context\n[Deep file](notes/details.md)\n');
  writeFileSync(join(child, 'notes/details.md'), '# Details\n');
  const before = readFileSync(join(root, 'AGENTS.md'), 'utf8');
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const headers = await sessionHeaders(page);
  const previous = await (await page.request.get('/api/workspace', { headers })).json();
  for (const opened of previous.roots)
    await page.request.post('/api/close', { data: { path: opened.path }, headers });
  await page.goto('/');
  await runProjectsAction(page, 'Adicionar pasta');
  await page.getByLabel('Caminho da pasta').fill(root);
  await page.getByRole('button', { name: 'Abrir esta pasta' }).click();
  const parentPane = page.getByRole('region', { name: `Painel da pasta ${root}`, exact: true });
  const childPane = page.getByRole('region', { name: `Painel da pasta ${child}`, exact: true });
  await expect(parentPane).toBeVisible();
  // Opening selects no file; AGENTS.md is chosen in the structure (which stays) and its map is one switch
  // away. A single view has no header: the location of the top bar says what it shows.
  const location = page.locator('.breadcrumbs [aria-current="location"]');
  await expect(parentPane.locator('.scope-header')).toHaveCount(0);
  await expect(location).toHaveText('parent');
  await parentPane.locator('.structure-open', { hasText: 'AGENTS.md' }).click();
  await expect(location).toHaveText('AGENTS.md');
  await showFileMap(page);
  // A reference into a folder with its own entry stays in this view: the map of context.md, read in
  // research, as its own view showed it.
  await parentPane.locator('.react-flow__node-file').filter({ hasText: 'context.md' }).click();
  await expect(location).toHaveText('context.md');
  await expect(page.locator('.scope-pane')).toHaveCount(1);
  await expect(parentPane.locator('.file-tile.focused')).toContainText('context.md');
  await expect(
    parentPane.locator('.react-flow__node-file').filter({ hasText: 'CLAUDE.md' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Voltar seleção' }).click();
  await expect(location).toHaveText('AGENTS.md');
  await expect(page.locator('.scope-pane')).toHaveCount(1);
  // Expanding the tree does not navigate; clicking its folder name does, in the same view, with no line
  // that says a view opened by itself.
  await page.getByRole('button', { name: 'Recolher pasta research', exact: true }).click();
  await page.getByRole('button', { name: 'Expandir pasta research', exact: true }).click();
  await expect(page.locator('.inspector h2')).toHaveText('AGENTS.md');
  await page
    .locator('.tree-item')
    .filter({ hasText: /^researchinstruções próprias$/ })
    .click();
  await expect(location).toHaveText('research');
  await expect(page.locator('.scope-pane')).toHaveCount(1);
  await expect(page.getByText(/Aberta automaticamente/)).toHaveCount(0);
  await expect(
    page
      .locator('.tree-item')
      .filter({ hasText: /^researchinstruções próprias$/ })
      .locator('small'),
  ).toHaveAttribute('title', 'Pasta com instruções próprias: CLAUDE.md');
  // Abrir ao lado, in the inspector of the folder, gives it a view beside, on the folder, in the mode of
  // the view it was in (the map); the parent's view goes back to its own folder.
  await page
    .locator('.inspector')
    .getByRole('button', { name: 'Abrir ao lado', exact: true })
    .click();
  await expect(childPane).toBeVisible();
  await expect(page.locator('.scope-pane')).toHaveCount(2);
  await expect(page.locator('.inspector h2')).toHaveText('research');
  await expect(
    page.locator('.inspector').getByRole('button', { name: 'Abrir ao lado', exact: true }),
  ).toHaveCount(0);
  // At the folder of the view, the header shows its name alone, without a loose "." after it.
  await expect(parentPane.locator('.scope-location')).toHaveCount(0);
  await expect(childPane.locator('.scope-location')).toHaveCount(0);
  await expect(childPane.locator('.scope-header')).not.toContainText('.');
  // Its header: the name, with the path in the tooltip; no containment label, no details.
  await expect(childPane.locator('.scope-name')).toHaveAttribute('title', child);
  await expect(childPane.locator('.scope-parent, .scope-details, .scope-reason')).toHaveCount(0);
  await expect(childPane.getByText(/Filho de/)).toHaveCount(0);
  const parentBox = await parentPane.boundingBox();
  const childBox = await childPane.boundingBox();
  expect(childBox!.x).toBeGreaterThan(parentBox!.x);
  expect(Math.abs(childBox!.y - parentBox!.y)).toBeLessThan(2);
  await page.screenshot({ path: test.info().outputPath('parallel-directory-scopes.png') });
  // File navigation inside it goes to its view and exposes clickable real ancestors.
  await page
    .locator('.tree-item')
    .filter({ hasText: /^context.md$/ })
    .click();
  await expect(page.locator('.inspector h2')).toHaveText('context.md');
  await expect(childPane.locator('.scope-location')).toContainText('context.md');
  await expect(parentPane.locator('.scope-location')).toHaveCount(0);
  await expect(
    page
      .getByRole('navigation', { name: 'Localização' })
      .getByRole('button', { name: 'research', exact: true }),
  ).toHaveAttribute('title', child);
  await page.getByRole('button', { name: 'Voltar seleção' }).click();
  await expect(page.locator('.inspector h2')).toHaveText('research');
  await expect(page.locator('.scope-pane')).toHaveCount(2);
  await page.getByRole('button', { name: 'Voltar seleção' }).click();
  await expect(page.locator('.scope-pane')).toHaveCount(1);
  await page.getByRole('button', { name: 'Avançar seleção' }).click();
  await expect(page.locator('.scope-pane')).toHaveCount(2);
  await runMoreAction(page, 'Ativar tema claro');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await runMoreAction(page, 'Ativar tema escuro');
  await page.setViewportSize({ width: 749, height: 396 });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          document.documentElement.scrollHeight <= innerHeight,
      ),
    )
    .toBe(true);
  await expect(parentPane.locator('.file-tile.entry').first()).toBeInViewport({ ratio: 0.6 });
  // The view beside has its folder selected, in the mode it opened with (the map): its structure, one
  // switch away, shows the entry first among files.
  await expect(
    childPane.getByRole('button', { name: 'Mapa de research', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await childPane.getByRole('button', { name: 'Estrutura de research', exact: true }).click();
  await expect(childPane.locator('.structure-row.kind-entry').first()).toBeInViewport({
    ratio: 0.6,
  });
  // Switched to its folder map in this compact window, the entry tile is framed in view.
  await childPane.getByRole('button', { name: 'Mapa de research', exact: true }).click();
  await expect(childPane.locator('.file-tile.entry').first()).toBeInViewport({ ratio: 0.6 });
  await page.screenshot({ path: test.info().outputPath('parallel-directory-scopes-compact.png') });
  // The view beside closes by "Fechar vista"; the parent's view shows its folder.
  await childPane.getByRole('button', { name: 'Fechar vista research', exact: true }).click();
  await expect(page.locator('.scope-pane')).toHaveCount(1);
  await expect(location).toHaveText('parent');
  // A file inside it, chosen again, stays in the one view.
  await page.setViewportSize({ width: 1536, height: 960 });
  await page
    .locator('.tree-item')
    .filter({ hasText: /^context.md$/ })
    .click();
  await expect(page.locator('.scope-pane')).toHaveCount(1);
  await expect(location).toHaveText('context.md');
  // Re-reading reflects entry files added or removed outside the application: without its CLAUDE.md,
  // research is no longer a folder that opens beside; with it again, it is.
  await page
    .locator('.tree-item')
    .filter({ hasText: /^researchinstruções próprias$/ })
    .click();
  unlinkSync(join(child, 'CLAUDE.md'));
  await page.getByRole('button', { name: 'Reler projetos', exact: true }).click();
  await expect(page.locator('.tree-item').filter({ hasText: /^research$/ })).toBeVisible();
  await expect(
    page.locator('.inspector').getByRole('button', { name: 'Abrir ao lado', exact: true }),
  ).toHaveCount(0);
  writeFileSync(join(child, 'CLAUDE.md'), '# Restored child entry\n[Context](context.md)\n');
  await page.getByRole('button', { name: 'Reler projetos', exact: true }).click();
  await page
    .locator('.inspector')
    .getByRole('button', { name: 'Abrir ao lado', exact: true })
    .click();
  await expect(page.locator('.scope-pane')).toHaveCount(2);
  await page
    .locator('.tree-item')
    .filter({ hasText: /^context.md$/ })
    .click();
  await expect(childPane.locator('.scope-location')).toContainText('context.md');
  // A view opened beside stays while its folder is read, also without its entry.
  unlinkSync(join(child, 'CLAUDE.md'));
  await page.getByRole('button', { name: 'Reler projetos', exact: true }).click();
  await expect(page.locator('.scope-pane')).toHaveCount(2);
  await expect(page.locator('.inspector h2')).toHaveText('context.md');
  await expect(childPane.locator('.scope-location')).toContainText('context.md');
  // Read as any folder of the project: the map of context.md there is the one the parent's view shows,
  // with the parent's AGENTS.md, and nothing in the view says it has an entry of its own.
  const tiles = (pane: Locator) =>
    pane
      .locator('.react-flow__node-file strong')
      .evaluateAll((names) => names.map((name) => name.getAttribute('title')).sort());
  const mapOfContext = async (pane: Locator, toggle: Locator) => {
    if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
    const marked = pane.locator('.folder-map .file-tile.item-tile.focused');
    if (await marked.count()) await marked.click();
    await expect(pane.locator('.folder-map')).toHaveCount(0);
    await expect(pane.locator('.file-tile.focused strong')).toHaveAttribute(
      'title',
      join(child, 'context.md'),
    );
    return tiles(pane);
  };
  const beside = await mapOfContext(
    childPane,
    childPane.getByRole('button', { name: 'Mapa de research', exact: true }),
  );
  expect(beside).toEqual(
    [join(root, 'AGENTS.md'), join(child, 'context.md'), join(child, 'notes/details.md')].sort(),
  );
  await expect(page.locator('.tree-item').filter({ hasText: /^research$/ })).toBeVisible();
  await childPane.getByRole('button', { name: 'Fechar vista research', exact: true }).click();
  await expect(page.locator('.scope-pane')).toHaveCount(1);
  await page
    .locator('.tree-item')
    .filter({ hasText: /^context.md$/ })
    .click();
  expect(
    await mapOfContext(
      parentPane,
      page.locator('#top-view-mode').getByRole('button', { name: 'Mapa de parent', exact: true }),
    ),
  ).toEqual(beside);
  expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toBe(before);
  expect(errors).toEqual([]);
});
