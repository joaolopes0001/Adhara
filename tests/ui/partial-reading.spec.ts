import { expect, test, type Page } from '@playwright/test';
import { auditFiles, auditRows, auditTab } from './audit-list';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  closeAllProjects,
  enterProject,
  expectSummaryRow,
  openSummary,
  partialStatus,
  scanCounts,
  sessionHeaders,
  summaryRow,
} from './helpers';

// A reading is partial for the same reasons the CLI answers "inconclusive": besides the inventory limit
// (reader-limits.spec.ts, with a strip below the header) and the relation cap, a text over the size
// limit or a file that cannot be read. Those show "Leitura parcial" at the end of the bottom bar, in the
// warning colour, and a link in the Summary, with no strip (only the inventory limit has one); a complete reading shows neither.
// openOnly of helpers.ts for one root, and then it reloads the page; nothing is returned.
async function openOnly(page: Page, root: string) {
  const headers = await sessionHeaders(page);
  await closeAllProjects(page, headers);
  expect((await page.request.post('/api/open', { headers, data: { path: root } })).status()).toBe(
    200,
  );
  await page.goto('/');
}

function folder(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'aae-partial-reading-'));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(root, name), body);
  return root;
}

test('partial reading: a text over the size limit gives "Leitura parcial" in the bar and the link of the Summary, not the strip', async ({
  page,
}) => {
  const root = folder({
    'AGENTS.md': '# Entrada\n[Grande](grande.md)\n',
    // Over the 1 MiB limit of one text: listed, not analysed.
    'grande.md': `# Grande\n${'linha sem referências\n'.repeat(60000)}`,
  });
  await openOnly(page, root);
  // "Leitura parcial" in the bar, in the warning colour; the causes in its tooltip.
  const partial = partialStatus(page);
  await expect(partial).toHaveText('Leitura parcial');
  await expect(partial).toHaveClass(/tone-warning/);
  await expect(partial).toHaveAttribute(
    'title',
    'Leitura parcial (limite de texto): pode faltar observação.',
  );
  // It opens the Summary on Scan, which says the cause as a fact, with its count and its base.
  await partial.click();
  await expect(page.locator('.summary-content [role="tab"][data-tab="scan"]')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  expect(await scanCounts(page)).toMatchObject({ listed: 2, read: 1, limit: 1 });
  await openSummary(page, 'scan');
  const row = summaryRow(page, 'limit');
  await expect(row.locator('.summary-number')).toHaveText('1');
  await expect(row.locator('.summary-detail')).toHaveText('acima do limite de tamanho');
  await expect(page.locator('.error-banner')).toHaveCount(0);
  await row.getByRole('button').click();
  // The audit opens on the warnings, with the type of limit chosen and its file open.
  await expect(auditTab(page, 'Avisos')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Tipo de observação')).toHaveValue('limit');
  await expect(auditFiles(page).first().locator('.observation-group-head')).toContainText(
    'grande.md',
  );
  await expect(auditRows(page).first()).toBeVisible();
});

test('partial reading: a file that cannot be read gives the link of the Summary, which opens the read failures', async ({
  page,
}) => {
  const root = folder({ 'AGENTS.md': '# Entrada\n[Fechado](fechado.md)\n', 'fechado.md': '# x\n' });
  chmodSync(join(root, 'fechado.md'), 0o000);
  let readable = false;
  try {
    readFileSync(join(root, 'fechado.md'));
    readable = true;
  } catch {
    /* Expected: the permission is what this test needs. */
  }
  test.skip(readable, 'Running with privileges that read any file: no read failure to show.');
  try {
    await openOnly(page, root);
    await expect(partialStatus(page)).toHaveAttribute(
      'title',
      'Leitura parcial (arquivo ilegível): pode faltar observação.',
    );
    await openSummary(page, 'scan');
    const row = summaryRow(page, 'unreadable');
    const link = row.getByRole('button');
    await expect(row.locator('.summary-number')).toHaveText('1');
    await expect(link).toHaveText('Falhas de leitura');
    await expect(page.locator('.error-banner')).toHaveCount(0);
    await link.click();
    await expect(auditTab(page, 'Avisos')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByLabel('Tipo de observação')).toHaveValue('unreadable');
    await expect(auditFiles(page).first().locator('.observation-group-head')).toContainText(
      'fechado.md',
    );
  } finally {
    chmodSync(join(root, 'fechado.md'), 0o644);
  }
});

test('partial reading: a name that is not UTF-8 leaves its folder read in part, and says why', async ({
  page,
}) => {
  const root = folder({ 'AGENTS.md': '# Entrada\n[Nota](notas/a.md)\n' });
  mkdirSync(join(root, 'notas'));
  writeFileSync(join(root, 'notas', 'a.md'), '# A\n');
  // The name `n\xff.md` as bytes: it is not valid UTF-8, so it cannot enter the model.
  writeFileSync(
    Buffer.concat([Buffer.from(`${root}/notas/`), Buffer.from([0x6e, 0xff, 0x2e, 0x6d, 0x64])]),
    '# x\n',
  );
  await openOnly(page, root);
  // A name that cannot be listed: apart from the files listed, which it is not one of.
  await expectSummaryRow(page, 'scan', 'unlisted', '1');
  // Not the inventory limit: no strip.
  await expect(page.locator('.error-banner')).toHaveCount(0);
  const name = root.split('/').at(-1)!;
  // From Home, the list of projects, by the row of the project.
  await enterProject(page, name);
  const structure = page.getByRole('region', { name: `Estrutura de ${name}` }).first();
  const listing = structure
    .locator('.structure-row.is-folder', { hasText: 'notas' })
    .locator('.structure-listing');
  // Before: the folder said nothing, as if listed whole.
  await expect(listing).toHaveText('lida em parte · 1 item fora');
  await expect(listing).toHaveAttribute('title', /não é UTF-8 válido/);
  await expect(listing).not.toHaveAttribute('title', /limite de itens/);
  // The inspector of the folder says the cause and shows the observation that names the file.
  await page.locator('.explorer .tree-item', { hasText: 'notas' }).click();
  const inside = page.getByRole('region', { name: 'Estrutura de notas' }).first();
  await expect(inside.locator('.structure-summary .structure-listing')).toHaveAttribute(
    'title',
    /não é UTF-8 válido/,
  );
  // A file opens the inspector; the folder then shows its overview there.
  await page.locator('.explorer .tree-item', { hasText: 'a.md' }).click();
  await expect(page.locator('.inspector h2')).toHaveText('a.md');
  await page.locator('.explorer .tree-item', { hasText: 'notas' }).click();
  await expect(page.locator('.directory-overview h2')).toHaveText('notas');
  await expect(page.locator('.directory-listing')).toHaveText(
    'Lida em parte · 1 item fora (nome que não é UTF-8 válido: veja a observação abaixo).',
  );
  await expect(page.locator('.directory-overview')).toContainText('n\\xff.md');
});

test('partial reading: a complete reading shows neither the strip, nor "Leitura parcial", nor a cause in the Summary', async ({
  page,
}) => {
  const root = folder({ 'AGENTS.md': '# Entrada\n[Nota](nota.md)\n', 'nota.md': '# Nota\n' });
  await openOnly(page, root);
  await expect(partialStatus(page)).toHaveCount(0);
  await expect(page.locator('.status-bar')).not.toContainText(/\d/);
  const summary = await openSummary(page, 'scan');
  // The files read and the zero of those not read by a limit; the rows with zero are left out.
  expect(
    await summary
      .locator('[data-row]')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-row'))),
  ).toEqual(['read', 'limit']);
  expect(await scanCounts(page)).toMatchObject({ listed: 2, read: 2, limit: 0 });
  await openSummary(page, 'scan');
  await expect(summary.locator('.tone-warning')).toHaveCount(0);
  await expect(page.locator('.error-banner')).toHaveCount(0);
});

test('partial reading: "Leitura parcial" opens the Summary on the project where the scan was cut, also from another project, or on every project when it was cut in two', async ({
  page,
}) => {
  const base = mkdtempSync(join(tmpdir(), 'aae-partial-where-'));
  const big = `# Grande\n${'linha sem referências\n'.repeat(60000)}`;
  const project = (name: string, files: Record<string, string>) => {
    mkdirSync(join(base, name));
    for (const [file, body] of Object.entries(files)) writeFileSync(join(base, name, file), body);
    return join(base, name);
  };
  const cortado = project('cortado', {
    'AGENTS.md': '# Cortado\n[G](grande.md)\n',
    'grande.md': big,
  });
  const inteiro = project('inteiro', {
    'AGENTS.md': '# Inteiro\n[N](nota.md)\n',
    'nota.md': '# N\n',
  });
  const outro = project('outro', { 'AGENTS.md': '# Outro\n[G](grande.md)\n', 'grande.md': big });
  const headers = await sessionHeaders(page);
  const open = async (roots: string[]) => {
    await closeAllProjects(page, headers);
    for (const path of roots)
      expect((await page.request.post('/api/open', { headers, data: { path } })).status()).toBe(
        200,
      );
    await page.goto('/');
  };
  // In the view of "inteiro", read whole: the Summary of "cortado", which says what was not read.
  await open([cortado, inteiro]);
  await enterProject(page, 'inteiro');
  await partialStatus(page).click();
  const cut = page.getByRole('dialog', { name: 'Resumo · cortado' });
  await expect(cut).toBeVisible();
  await expect(cut.getByRole('tab', { name: 'Leitura', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(cut.getByLabel('Projeto do resumo')).toHaveValue(cortado);
  await expect(summaryRow(page, 'limit').locator('.summary-number')).toHaveText('1');
  await page.keyboard.press('Escape');
  // Opened by its button, the Summary follows the view again.
  await page.locator('[data-tour="status"]').click();
  await expect(page.getByRole('dialog', { name: 'Resumo · inteiro' })).toBeVisible();
  await page.keyboard.press('Escape');
  // Cut in two projects: every project, with both files not read.
  await open([cortado, inteiro, outro]);
  await enterProject(page, 'inteiro');
  await partialStatus(page).click();
  const every = page.getByRole('dialog', { name: 'Resumo · todos os projetos' });
  await expect(every).toBeVisible();
  await expect(summaryRow(page, 'limit').locator('.summary-number')).toHaveText('2');
});
