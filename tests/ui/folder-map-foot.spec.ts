// Items without arrows to the other items have their cards in a block apart, which "Com vínculo" hides (the Structure and the tree list them all); what the map leaves out is said in its corner, beside the legend.
import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { enterProject, openOnly, writeTree } from './helpers';

/** A project whose root has two items that reference each other and many that reference nothing. */
function fixture() {
  const root = join(mkdtempSync(join(tmpdir(), 'aae-map-foot-')), 'um');
  const files: Record<string, string> = { 'AGENTS.md': '# raiz\n[a](a.md)\n', 'a.md': '# a\n' };
  for (let i = 0; i < 14; i++) files[`solto-com-nome-comprido-${i}.md`] = '# s\n';
  writeTree(root, files);
  return root;
}

async function framed(view: Locator) {
  await expect(view.locator('.react-flow__node-file').first()).toBeVisible();
  let last = '';
  await expect
    .poll(async () => {
      const now = await view
        .locator('.react-flow__viewport')
        .evaluate((element) => (element as HTMLElement).style.transform);
      const still = now === last;
      last = now;
      return still;
    })
    .toBe(true);
}

test('the map of a folder ends at the foot of the view: the items without arrows in a block of cards, in the Structure and in the tree', async ({
  page,
}) => {
  const root = fixture();
  await page.setViewportSize({ width: 1280, height: 694 });
  const close = await openOnly(page, [root]);
  await page.goto('/');
  // A stale `aae-folder-strip` preference changes nothing.
  await page.evaluate(() => localStorage.setItem('aae-folder-strip', 'open'));
  await page.reload();
  await enterProject(page, 'um');
  await page.getByRole('button', { name: 'Mapa de um', exact: true }).click();
  const view = page.locator(`.scope-pane[data-scope="${root}"]`);
  await framed(view);
  // Two cards with one arrow without a number, and a card for each of the fourteen loose files, apart.
  await expect(view.locator('.react-flow__node-file')).toHaveCount(16);
  await expect(view.locator('.react-flow__node-rule')).toHaveCount(1);
  await expect(view.locator('.folder-strip')).toHaveCount(0);
  await expect(view.getByText(/Sem ligação/)).toHaveCount(0);
  const foot = await view.evaluate((pane) => {
    const area = pane.querySelector('.folder-map .map-area')!;
    return {
      next: area.nextElementSibling === null,
      gap: pane.getBoundingClientRect().bottom - area.getBoundingClientRect().bottom,
    };
  });
  expect(foot.next).toBe(true);
  expect(foot.gap).toBeLessThanOrEqual(1);
  // Nothing is left out of this drawing, so the corner says nothing about it; the legend says what an
  // arrow without a number is.
  await expect(view.locator('.map-notes')).toHaveCount(0);
  await view.locator('.canvas-legend summary').click();
  await expect(
    view.locator('.canvas-legend > div > small', { hasText: 'Seta sem número: 1 referência' }),
  ).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.screenshot({ path: test.info().outputPath('no-line.png') });
  // "Com vínculo" leaves only the two cards with an arrow.
  await view.getByRole('button', { name: 'Com vínculo · 2', exact: true }).click();
  await expect(view.locator('.react-flow__node-file')).toHaveCount(2);
  await expect(view.locator('.react-flow__node-rule')).toHaveCount(0);
  await view.getByRole('button', { name: 'Todos · 16', exact: true }).click();
  // The Structure lists them, and so does the tree.
  await page.getByRole('button', { name: 'Estrutura de um', exact: true }).click();
  await expect(
    view.locator('.structure-open', { hasText: /^solto-com-nome-comprido-\d+\.md$/ }),
  ).toHaveCount(14);
  await expect(page.locator('.tree-item', { hasText: /solto-com-nome-comprido-/ })).toHaveCount(14);
  await close();
});
