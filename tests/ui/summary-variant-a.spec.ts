import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { auditTab } from './audit-list';
import { enterProject, openOnly, summaryRow, writeTree } from './helpers';

// The other place of the Summary, chosen by `?variante=a`: a box under a button of the top bar, with the same
// tabs and lists as the bottom panel. Esc, a click outside or the focus leaving close it, as they close the
// menus; what a link of it opens closes it first.

/** A project read whole: two files, one missing target. */
function whole() {
  const root = join(mkdtempSync(join(tmpdir(), 'aae-summary-a-')), 'inteiro');
  writeTree(root, {
    'AGENTS.md': '# Entrada\n[Nota](nota.md)\n[Falta](falta.md)\n',
    'nota.md': '# Nota\n',
  });
  return root;
}

async function open(page: Page) {
  const root = whole();
  const close = await openOnly(page, [root]);
  await page.goto('/?variante=a');
  await enterProject(page, 'inteiro');
  const button = page.locator('.app-header').getByRole('button', { name: 'Resumo', exact: true });
  const box = page.getByRole('dialog', { name: 'Resumo · inteiro' });
  return { root, close, button, box };
}

test('Summary, top bar variant: the button opens the box under it, with the tabs and the focus; the tools of the bottom bar do not have it', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const { close, button, box } = await open(page);
  await expect(button).toHaveAttribute('data-tour', 'status');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(
    page.locator('.dock-tools').getByRole('button', { name: 'Resumo', exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('.dock-tools [data-tour="status"]')).toHaveCount(0);
  await button.click();
  await expect(box).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(box.getByRole('tab', { name: 'Leitura', exact: true })).toBeFocused();
  await expect(box.getByRole('tab')).toHaveText(['Leitura', 'Carregado', 'Referências']);
  // Under the button, aligned to its right edge, inside the window.
  const [frame, anchor] = [(await box.boundingBox())!, (await button.boundingBox())!];
  expect(frame.y).toBeGreaterThanOrEqual(anchor.y + anchor.height);
  expect(Math.abs(frame.x + frame.width - (anchor.x + anchor.width))).toBeLessThanOrEqual(1);
  const footer = (await page.locator('.app-footer').boundingBox())!;
  expect(frame.y + frame.height).toBeLessThanOrEqual(footer.y);
  // The same lists as the panel.
  await expect(summaryRow(page, 'read').locator('.summary-number')).toHaveText('2');
  await box.getByRole('tab', { name: 'Referências', exact: true }).click();
  await expect(summaryRow(page, 'written').locator('.summary-number')).toHaveText('2');
  await expect(summaryRow(page, 'unresolved').locator('.summary-number')).toHaveText('1');
  // Esc closes it, with the focus back on the button.
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  // A click outside closes it, as it does the menus; a second click on the button too.
  await button.click();
  await expect(box).toBeVisible();
  const structure = (await page.locator('.structure-view').first().boundingBox())!;
  await page.mouse.click(structure.x + 20, structure.y + structure.height - 10);
  await expect(box).toHaveCount(0);
  await button.click();
  await expect(box).toBeVisible();
  await button.click();
  await expect(box).toHaveCount(0);
  // A link closes it and opens what it names: the targets not found, in the Audit.
  await button.click();
  await box.getByRole('tab', { name: 'Referências', exact: true }).click();
  await summaryRow(page, 'unresolved').getByRole('button').click();
  await expect(box).toHaveCount(0);
  await expect(auditTab(page, 'Todas')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Tipo de observação')).toHaveValue('unresolved-targets');
  await close();
  expect(errors).toEqual([]);
});

test('Summary, top bar variant: the focus leaving it closes it, also past the last link', async ({
  page,
}) => {
  const { close, button, box } = await open(page);
  await button.click();
  await box.getByRole('tab', { name: 'Referências', exact: true }).click();
  const link = summaryRow(page, 'unresolved').getByRole('button');
  // Back to the button, which belongs to it, it stays open: the tab, then the button.
  await link.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(box.getByRole('tab', { name: 'Referências', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(button).toBeFocused();
  await expect(box).toBeVisible();
  // Tab past its last control: the focus leaves it, and it closes.
  await box.getByRole('button').last().focus();
  await page.keyboard.press('Tab');
  await expect(box).toHaveCount(0);
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  // The focus taken away by other means, to the page itself, closes it too.
  await button.click();
  await expect(box).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await expect(box).toHaveCount(0);
  await close();
});

test.describe('at 749×396', () => {
  test.use({ viewport: { width: 749, height: 396 } });
  test('Summary, top bar variant: the box fits the window, scrolling inside, and the button keeps only its icon', async ({
    page,
  }) => {
    const { close, button, box } = await open(page);
    await expect(button).toHaveAccessibleName('Resumo');
    await expect(button.locator('span')).toBeHidden();
    await button.click();
    await expect(box).toBeVisible();
    const frame = (await box.boundingBox())!;
    expect(frame.x).toBeGreaterThanOrEqual(0);
    expect(frame.x + frame.width).toBeLessThanOrEqual(749);
    const footer = (await page.locator('.app-footer').boundingBox())!;
    expect(frame.y + frame.height).toBeLessThanOrEqual(footer.y);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(0);
    await page.screenshot({ path: test.info().outputPath('summary-a-749.png') });
    await close();
  });
});
