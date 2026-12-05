import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { auditTab } from './audit-list';
import { pickFile, still } from './edit-helpers';
import {
  ALERT_ICONS,
  closeSummary,
  colorOf,
  enterProject,
  folderSummary,
  newProfile,
  openOnly,
  openSummary,
  partialStatus,
  readable,
  scanCounts,
  sessionHeaders,
  showMap,
  summaryContent,
  summaryRow,
  summaryTool,
  summaryTotal,
  toneColor,
  writeTree,
} from './helpers';

// The Summary (the default variant: the bottom panel, beside Trace, Audit and Changes) gathers the numbers
// of the scan in three tabs of lists: Scan (the files listed, in parts that add up to them), Loaded (what each
// harness loads from the project's files) and References (of the project, then of the folder of the active
// view). The bottom bar keeps only "Leitura parcial", in the warning colour, when a limit or a failure cut the
// scan. The causes of a partial scan and the targets not found open the Audit. The tools count in one format
// ("Auditoria · 5"), and the explorer counts with the bases of the Summary.

/** The synthetic audit lab (tests/create_audit_lab.py): a partial scan, symlinks, three projects. */
function lab() {
  const { lab } = JSON.parse(
    execFileSync(
      'python3',
      [
        'tests/create_audit_lab.py',
        '--destination',
        join(mkdtempSync(join(tmpdir(), 'aae-status-lab-')), 'lab'),
      ],
      { encoding: 'utf8' },
    ),
  );
  return [join(lab, 'aurora'), join(lab, 'compartilhado'), join(lab, 'sem-entrada')];
}

/** A project read whole: two files, one missing target. */
function whole() {
  const root = join(mkdtempSync(join(tmpdir(), 'aae-status-')), 'inteiro');
  writeTree(root, {
    'AGENTS.md': '# Entrada\n[Nota](nota.md)\n[Falta](falta.md)\n',
    'nota.md': '# Nota\n',
  });
  return root;
}

/** A symbolic link next to the file it points to: listed, never followed, and not a file of any count. */
function linked() {
  const root = join(mkdtempSync(join(tmpdir(), 'aae-status-link-')), 'vinculos');
  writeTree(root, { 'AGENTS.md': '# Entrada\n[B](docs/b.md)\n', 'docs/b.md': '# B\n' });
  symlinkSync('b.md', join(root, 'docs', 'atalho.md'));
  return root;
}

/**
 * Past the cap of 100,000 relations: an observation of the whole scan, without a file. With `large`, also a
 * text over the size limit, a warning with a file, whose group comes before the cap's in the Audit.
 */
function overCap(large = false) {
  const root = join(mkdtempSync(join(tmpdir(), 'aae-status-cap-')), 'teto');
  const many = '[t](t.md)\n'.repeat(60000);
  writeTree(root, {
    'AGENTS.md': '# Entrada\n[A](docs/a.md)\n[B](docs/b.md)\n',
    'docs/t.md': '# t\n',
    'docs/a.md': many,
    'docs/b.md': many,
    ...(large ? { 'docs/grande.md': `# G\n${'x'.repeat(1_100_000)}\n` } : {}),
  });
  return root;
}

async function workspace(page: Page) {
  const headers = await sessionHeaders(page);
  return await (await page.request.get('/api/workspace', { headers })).json();
}

/** Every text node of `scope` that is on the screen: its size in CSS px. */
const textSizes = (scope: Locator) =>
  scope.evaluate((root) => {
    const sizes: number[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      if (node.textContent?.trim())
        sizes.push(parseFloat(getComputedStyle(node.parentElement!).fontSize));
    return sizes;
  });

/** The keys of the rows of the open tab, in order. */
const rowKeys = (page: Page) =>
  page
    .locator('.summary-tabpanel [data-row]')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-row')));
/** The number of a row as a number (the Portuguese separator of thousands taken out). */
/** The number of a row of the Summary; a row with zero is left out. */
const rowNumber = async (page: Page, key: string) => {
  const number = summaryRow(page, key).locator('.summary-number');
  return (await number.count()) ? Number((await number.textContent())!.replace(/\D/g, '')) : 0;
};

test('Summary: the lab (a partial scan) has "Leitura parcial" in the bar, and the Scan tab adds up to the files listed, each number once, with its base', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const close = await openOnly(page, lab());
  await page.goto('/');
  const model = await workspace(page);
  const files = model.stats.files;

  // The bar: one control at the right, in the warning colour, with no number; the Summary is a button of
  // the top bar, not a tool of the bottom one.
  const partial = partialStatus(page);
  await expect(partial).toHaveText('Leitura parcial');
  expect(await colorOf(partial)).toBe(await toneColor(page, 'warning'));
  const bar = page.locator('.app-footer');
  await expect(bar.locator('.status-bar')).not.toContainText(/\d/);
  for (const gone of ['Pronto', 'Somente leitura', 'projetos', 'relações', 'citados', 'lidos'])
    await expect(bar).not.toContainText(gone);
  await expect(bar.getByRole('button', { name: 'Estado', exact: true })).toHaveCount(0);
  const tool = summaryTool(page);
  await expect(tool).toHaveAccessibleName('Resumo');
  await expect(page.locator('.app-header [data-tour="status"]')).toHaveCount(1);
  await expect(bar.getByRole('button', { name: 'Resumo', exact: true })).toHaveCount(0);

  // "Leitura parcial" opens the Summary on Scan, with the focus, on the project where the scan was cut:
  // aurora, the only one of the three with a cause, also from Home.
  await partial.click();
  const cut = page.getByRole('dialog', { name: 'Resumo · aurora' });
  await expect(cut).toBeVisible();
  await expect(cut.getByRole('tab', { name: 'Leitura', exact: true })).toBeFocused();
  await expect(cut.getByLabel('Projeto do resumo')).toHaveValue(
    model.roots.find((root: { name: string }) => root.name === 'aurora').path,
  );
  await expect(summaryRow(page, 'limit').locator('.summary-number')).toHaveText('1');
  await expect(summaryRow(page, 'unreadable').locator('.summary-number')).toHaveText('1');
  // Every project, from its selector: the numbers of the three.
  await cut.getByLabel('Projeto do resumo').selectOption('');
  const panel = page.getByRole('dialog', { name: 'Resumo · todos os projetos' });
  await expect(panel).toBeVisible();
  const scanTab = panel.getByRole('tab', { name: 'Leitura', exact: true });
  await expect(scanTab).toHaveAttribute('aria-selected', 'true');
  await scanTab.focus();
  await expect(tool).toHaveAttribute('aria-expanded', 'true');
  await expect(panel.getByRole('tab')).toHaveText(['Leitura', 'Carregado', 'Referências']);
  await expect(panel.getByLabel('Projeto do resumo')).toHaveValue('');
  await expect(panel.locator('.summary-meta')).toHaveText(
    /^Leitura de hoje, \d{2}:\d{2} · 3 projetos abertos · somente leitura$/,
  );
  // The base once, in the heading of the block, with the total; the parts below it.
  await expect(panel.locator('.summary-heading')).toHaveText([
    `Arquivos listados nos projetos abertos${files}`,
  ]);
  // No file of another type in the lab: a row with zero is left out, except the files not read by a limit.
  expect(await rowKeys(page)).toEqual(['read', 'limit', 'unreadable', 'symlinks']);
  const counted = (predicate: (node: Record<string, string>) => boolean) =>
    model.nodes.filter(
      (node: Record<string, string>) =>
        !['directory', 'unresolved', 'symlink'].includes(node.kind) && predicate(node),
    ).length;
  expect(await rowNumber(page, 'read')).toBe(model.stats.parsed);
  expect(await rowNumber(page, 'limit')).toBe(
    counted((node) => ['size', 'budget'].includes(node.skippedBy)),
  );
  expect(await rowNumber(page, 'unreadable')).toBe(
    counted((node) => node.skippedBy === 'unreadable'),
  );
  expect(await rowNumber(page, 'symlinks')).toBe(
    model.nodes.filter((node: { kind: string }) => node.kind === 'symlink').length,
  );
  // The four parts add up to the files listed.
  expect(
    (await rowNumber(page, 'read')) +
      (await rowNumber(page, 'other')) +
      (await rowNumber(page, 'limit')) +
      (await rowNumber(page, 'unreadable')),
  ).toBe(files);
  await expect(panel.locator('.summary-row .summary-name')).toHaveText([
    'Lidos em busca de referências',
    'Não lidos',
    'Falhas de leitura',
    'Links simbólicos',
  ]);
  const details = await panel.locator('.summary-row > .summary-detail').allTextContents();
  expect(details[0]).toBe('.md .markdown .txt .json .yaml .yml .toml');
  // No file of another type in the lab.
  expect(await rowNumber(page, 'other')).toBe(0);
  expect(details.slice(1)).toEqual([
    'acima do limite de tamanho',
    'falha ao abrir, listar ou decodificar',
    'listados, não seguidos',
  ]);
  // Colour only for the warnings: the two causes; the rest in the text colour.
  const warning = await toneColor(page, 'warning');
  for (const key of ['limit', 'unreadable'])
    expect(await colorOf(summaryRow(page, key).locator('.summary-number'))).toBe(warning);
  for (const key of ['read', 'symlinks'])
    expect(await colorOf(summaryRow(page, key).locator('.summary-number'))).not.toBe(warning);
  expect(await colorOf(summaryTotal(page, 'files'))).not.toBe(warning);
  // The links are underlined text, at least 24 px tall; no icon, no card and no type under 11 px.
  const links = panel.locator('.summary-tabpanel').getByRole('button');
  await expect(links).toHaveText(['Não lidos', 'Falhas de leitura']);
  for (const link of await links.all()) {
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(24);
    expect(await link.evaluate((item) => getComputedStyle(item).textDecorationLine)).toBe(
      'underline',
    );
  }
  await expect(panel.locator(ALERT_ICONS)).toHaveCount(0);
  await expect(panel.locator('.summary-tabpanel svg')).toHaveCount(0);
  expect(Math.min(...(await textSizes(panel)))).toBeGreaterThanOrEqual(11);
  expect(Math.min(...(await textSizes(page.locator('.app-footer'))))).toBeGreaterThanOrEqual(11);
  // The numbers in one column, at the right edge of the list.
  const rights = await panel
    .locator('.summary-tabpanel .summary-number')
    .evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().right)));
  expect(new Set(rights).size).toBe(1);

  // The keyboard: one tab stop for the tabs, the arrows, Home and End move between them.
  await page.keyboard.press('ArrowRight');
  const loadedTab = panel.getByRole('tab', { name: 'Carregado', exact: true });
  await expect(loadedTab).toBeFocused();
  await expect(loadedTab).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await expect(panel.getByRole('tab', { name: 'Referências', exact: true })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(scanTab).toBeFocused();
  await expect(panel.locator('[role="tab"][tabindex="0"]')).toHaveCount(1);
  // Tab goes to the project, then through the links; Esc closes and gives the focus to the button.
  await page.keyboard.press('Tab');
  await expect(panel.getByLabel('Projeto do resumo')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(summaryRow(page, 'limit').getByRole('button')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(tool).toBeFocused();
  await expect(tool).toHaveAttribute('aria-expanded', 'false');
  // A second press on the button closes it too.
  await tool.click();
  await expect(panel).toBeVisible();
  await tool.click();
  await expect(panel).toHaveCount(0);
  await expect(tool).toHaveAttribute('aria-expanded', 'false');

  // Each link opens the Audit on its cause.
  await openSummary(page, 'scan');
  await summaryRow(page, 'limit').getByRole('button').click();
  await expect(summaryContent(page)).toHaveCount(0);
  await expect(auditTab(page, 'Avisos')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Tipo de observação')).toHaveValue('limit');
  await openSummary(page, 'scan');
  await summaryRow(page, 'unreadable').getByRole('button').click();
  await expect(auditTab(page, 'Avisos')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Tipo de observação')).toHaveValue('unreadable');
  // References: the written references (no scope arrow) and the distinct targets not found.
  await openSummary(page, 'references');
  expect(await rowNumber(page, 'written')).toBe(
    model.edges.filter((edge: { kind: string }) => edge.kind !== 'scope').length,
  );
  expect(await rowNumber(page, 'unresolved')).toBe(
    model.nodes.filter((node: { kind: string }) => node.kind === 'unresolved').length,
  );
  // On Home there is no folder: only the block of the projects.
  await expect(page.locator('.summary-tabpanel .summary-block')).toHaveCount(1);
  await summaryRow(page, 'unresolved').getByRole('button').click();
  await expect(auditTab(page, 'Todas')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Tipo de observação')).toHaveValue('unresolved-targets');
  await close();
  expect(errors).toEqual([]);
});

test('Summary: it opens on the project of the active view, another one can be chosen, and the folder of the view is in References when it is of the project shown; the Structure keeps its counts (the lab)', async ({
  page,
}) => {
  const close = await openOnly(page, lab());
  await page.goto('/');
  const model = await workspace(page);
  await enterProject(page, 'aurora');
  const aurora = model.roots.find((root: { name: string }) => root.name === 'aurora').path;
  // The root of aurora, then a folder with files that were not read.
  for (const folder of [null, 'limites']) {
    if (folder) await page.locator('.structure-open', { hasText: folder }).first().click();
    const content = await openSummary(page, 'scan');
    await expect(page.getByRole('dialog', { name: 'Resumo · aurora' })).toBeVisible();
    await expect(content.getByLabel('Projeto do resumo')).toHaveValue(aurora);
    await expect(content.locator('.summary-heading')).toHaveText([
      /^Arquivos listados em aurora\d+$/,
    ]);
    // The files of aurora only, as the Audit's project filter counts them.
    const inAurora = model.nodes.filter(
      (node: { kind: string; path: string }) =>
        !['directory', 'unresolved', 'symlink'].includes(node.kind) &&
        node.path.startsWith(`${aurora}/`),
    ).length;
    expect(Number((await summaryTotal(page, 'files').textContent())!.replace(/\D/g, ''))).toBe(
      inAurora,
    );
    await openSummary(page, 'references');
    const headings = content.locator('.summary-heading');
    await expect(headings.first()).toHaveText('No projeto aurora');
    await expect(headings.nth(1)).toHaveText(
      folder ? `Na pasta ${folder}` : 'Na pasta raiz de aurora',
    );
    await closeSummary(page);
  }
  // The header of the Structure says only what a limit kept out ("não lido") and what the reader failed to
  // read ("falha de leitura"), apart, as the Summary and the class column say them; the Summary counts the
  // folder shown.
  const header = page.locator('.structure-summary').first();
  const unread = header.locator('.structure-unread');
  await expect(unread).toHaveText(['1 não lido', '1 falha de leitura']);
  expect((await folderSummary(page)).kinds).toBe('0 pastas · 2 arquivos');
  for (const part of await unread.all())
    expect(await colorOf(part)).toBe(await toneColor(page, 'warning'));
  await expect(unread.first()).toHaveAttribute('title', 'grande.md: acima do limite de tamanho');
  await expect(unread.last()).toHaveAttribute(
    'title',
    'invalido-utf8.md: falha ao abrir, listar ou decodificar',
  );
  // The same words in the class column of each file.
  await expect(
    page.locator('.structure-row', { hasText: 'grande.md' }).locator('.structure-state'),
  ).toHaveText('não lido');
  await expect(
    page.locator('.structure-row', { hasText: 'invalido-utf8.md' }).locator('.structure-state'),
  ).toHaveText('falha de leitura');
  // The Summary's rows of the same two parts, for the whole project.
  const scan = await openSummary(page, 'scan');
  await expect(scan.locator('[data-row="limit"] .summary-name')).toHaveText('Não lidos');
  await expect(scan.locator('[data-row="unreadable"] .summary-name')).toHaveText(
    'Falhas de leitura',
  );
  await closeSummary(page);
  await page.locator('.structure-up').click();
  await expect(header).not.toContainText('lido');
  // Every project from the selector, as the Audit's: the numbers of the three.
  const content = await openSummary(page, 'scan');
  await content.getByLabel('Projeto do resumo').selectOption('');
  await expect(page.getByRole('dialog', { name: 'Resumo · todos os projetos' })).toBeVisible();
  expect(Number((await summaryTotal(page, 'files').textContent())!.replace(/\D/g, ''))).toBe(
    model.stats.files,
  );
  await closeSummary(page);

  // A project chosen in the selector: its numbers, and no block for the folder of the view, which is of
  // another project.
  const shared = model.roots.find((root: { name: string }) => root.name === 'compartilhado').path;
  await openSummary(page, 'references');
  await expect(page.getByRole('dialog', { name: 'Resumo · aurora' })).toBeVisible();
  await expect(content.locator('[data-block="folder-references"]')).toContainText('aurora');
  await content.getByLabel('Projeto do resumo').selectOption(shared);
  await expect(page.getByRole('dialog', { name: 'Resumo · compartilhado' })).toBeVisible();
  await expect(content.locator('[data-block="project-references"]')).toContainText('compartilhado');
  await expect(content.locator('[data-block="folder-references"]')).toHaveCount(0);
  // Opened again, it follows the view: every project on Home, then the project entered.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Início', exact: true }).click();
  await openSummary(page, 'references');
  await expect(page.getByRole('dialog', { name: 'Resumo · todos os projetos' })).toBeVisible();
  await expect(content.locator('[data-block="folder-references"]')).toHaveCount(0);
  await closeSummary(page);
  await enterProject(page, 'compartilhado');
  await openSummary(page, 'references');
  await expect(page.getByRole('dialog', { name: 'Resumo · compartilhado' })).toBeVisible();
  await expect(content.getByLabel('Projeto do resumo')).toHaveValue(shared);
  await expect(content.locator('[data-block="folder-references"]')).toContainText('compartilhado');
  await close();
});

/**
 * The quantities on the screen, as "number word" keys (the number and the stem of the last word of what it
 * counts): the counts of the bottom bar's tools, the bar's right side, the Structure's header and every row
 * and heading of the Summary's tabs. "2 não lidos" is 2:lido; the row "Lidos em busca de referências" with 8
 * is 8:refe. The Structure's header counts its folder, a base of its own: its keys start with "folder:".
 */
async function quantities(page: Page) {
  const parts: string[] = await page.evaluate(() => {
    const found: string[] = [];
    for (const tool of document.querySelectorAll('.dock-tools > button')) {
      const count = tool.querySelector('.tool-count');
      if (count) found.push(`${count.textContent!.replace('·', '').trim()} ${tool.ariaLabel}`);
    }
    found.push(...document.querySelector('.status-bar')!.textContent!.split(' · '));
    for (const part of document.querySelectorAll('.structure-summary .structure-unread'))
      found.push(`folder:${part.textContent}`);
    return found.map((part) => part.trim()).filter((part) => /\d/.test(part));
  });
  for (const tab of ['scan', 'loaded', 'references'] as const) {
    const content = await openSummary(page, tab);
    for (const line of await content
      .locator('.summary-heading, .summary-row:not(.is-nested)')
      .evaluateAll((items) =>
        items.map((item) => {
          const number = item.querySelector('.summary-number')?.textContent ?? '';
          const name = item.querySelector('.summary-name, span:first-child')?.textContent ?? '';
          return `${number} ${name}`;
        }),
      ))
      if (/^\d/.test(line)) parts.push(line);
  }
  await closeSummary(page);
  return parts.map((part) => {
    const number = part.match(/\d[\d.]*/)![0];
    const word = part
      .replace(/[^\p{L} ]/gu, ' ')
      .trim()
      .split(/\s+/)
      .at(-1)!
      .toLowerCase();
    const base = part.startsWith('folder:') ? 'folder:' : '';
    return { part, key: `${base}${number}:${word.slice(0, 4)}` };
  });
}

test('Summary: no quantity is said twice among the tools, the bottom bar, the Structure header and the Summary (the lab)', async ({
  page,
}) => {
  const close = await openOnly(page, lab());
  await page.goto('/');
  await enterProject(page, 'aurora');
  // The root of aurora, then a folder with files that were not read.
  for (const folder of [null, 'limites']) {
    if (folder) await page.locator('.structure-open', { hasText: folder }).first().click();
    const found = await quantities(page);
    const keys = found.map((item) => item.key);
    expect(found.length).toBeGreaterThan(8);
    expect(new Set(keys).size, found.map((item) => item.part).join(' | ')).toBe(keys.length);
    // In limites, the header counts its folder in the categories of the Summary, which counts the project.
    if (folder) expect(keys).toEqual(expect.arrayContaining(['folder:1:lido', 'folder:1:leit']));
  }
  await close();
});

test('Summary: the targets not found of one project open the Audit in that project, and its note counts them there', async ({
  page,
}) => {
  const base = mkdtempSync(join(tmpdir(), 'aae-summary-notes-'));
  const one = join(base, 'uno');
  const two = join(base, 'dos');
  writeTree(one, { 'AGENTS.md': '# Uno\n[A](falta-a.md)\n[B](falta-b.md)\n[C](falta-c.md)\n' });
  writeTree(two, { 'AGENTS.md': '# Dos\n[X](falta-x.md)\n' });
  const close = await openOnly(page, [one, two]);
  await page.goto('/');
  await enterProject(page, 'dos');
  await openSummary(page, 'references');
  await expect(summaryRow(page, 'unresolved').locator('.summary-number')).toHaveText('1');
  await summaryRow(page, 'unresolved').getByRole('button').click();
  // The Audit takes the place of the box, which closes.
  await expect(page.getByRole('dialog', { name: /^Resumo/ })).toHaveCount(0);
  await expect(page.locator('.audit-content')).toBeVisible();
  await expect(page.getByLabel('Projeto da auditoria')).toHaveValue(two);
  const counting = page.locator('details.audit-counting');
  await counting.locator('summary').click();
  const note = page.locator('.unresolved-note');
  await expect(note).toHaveText(
    'Resumo: 1 destino distinto (1 não existe). Auditoria: 1 referência (1 ausente).',
  );
  // Every project: the four targets and the four references.
  await page.getByLabel('Projeto da auditoria').selectOption('');
  await expect(note).toHaveText(
    'Resumo: 4 destinos distintos (4 não existem). Auditoria: 4 referências (4 ausentes).',
  );
  await close();
});

test('Summary: the counts of the explorer and of the tools have the bases of the Summary and one format', async ({
  page,
}) => {
  const close = await openOnly(page, lab());
  await page.goto('/');
  const model = await workspace(page);
  await enterProject(page, 'aurora');
  const explorer = page.locator('.explorer');
  // "Todos" counts the files listed in the Summary (no symbolic link); the tab counts with "·" too.
  await expect(explorer.getByLabel('Classe dos arquivos').locator('option').first()).toHaveText(
    `Todos · ${model.stats.files}`,
  );
  // The Summary opens on aurora, the project of the view; with every project, the same count.
  const content = await openSummary(page, 'scan');
  await content.getByLabel('Projeto do resumo').selectOption('');
  await expect(summaryTotal(page, 'files')).toHaveText(String(model.stats.files));
  await closeSummary(page);
  await expect(explorer.locator('.small-tabs button').nth(1)).toHaveText(
    `Skills e objetos · ${model.objects.length}`,
  );

  // "Auditoria · N": the problems and warnings, as the Audit's tabs count them, in the strongest tone.
  const audit = page.locator('.dock-tools').getByRole('button', { name: 'Auditoria', exact: true });
  const count = audit.locator('.dock-count');
  await audit.click();
  const tabs = page.getByRole('tablist', { name: 'Nível das observações' });
  const tabCount = async (name: string) =>
    (await tabs.getByRole('tab', { name: new RegExp(`^${name}\\b`) }).count())
      ? Number(
          (await tabs.getByRole('tab', { name: new RegExp(`^${name}\\b`) }).textContent())!.replace(
            /\D/g,
            '',
          ),
        )
      : 0;
  const problems = await tabCount('Problemas');
  const warnings = await tabCount('Avisos');
  expect(problems + warnings).toBeGreaterThan(0);
  await expect(audit.locator('.tool-count')).toHaveText(` · ${problems + warnings}`);
  expect(await colorOf(count)).toBe(await toneColor(page, problems ? 'problem' : 'warning'));
  expect(await colorOf(audit.locator('.tool-count'))).not.toBe(await colorOf(count));
  await expect(audit).toHaveAttribute('title', /^\d+ problemas?(, \d+ avisos?)?$|^\d+ avisos?$/);
  // Changes uses the same format (a number only for a change), the number muted.
  const changes = page
    .locator('.dock-tools')
    .getByRole('button', { name: 'Alterações', exact: true });
  if (await changes.locator('.tool-count').count())
    expect(await colorOf(changes.locator('.dock-count'))).toBe(
      await colorOf(changes.locator('.tool-count')),
    );

  // "Com observações" counts and keeps exactly the files the observations column marks.
  const closed = explorer.locator('.tree-directory-toggle[aria-expanded="false"]');
  for (let turn = 0; turn < 200 && (await closed.count()); turn++) await closed.first().click();
  await expect(closed).toHaveCount(0);
  const marked = await explorer
    .locator('.tree-file-row.has-marker .tree-item')
    .evaluateAll((items) => items.map((item) => item.getAttribute('title')).sort());
  expect(marked.length).toBeGreaterThan(0);
  const observed = explorer.getByRole('button', { name: /^Com observações/ });
  await expect(observed).toHaveText(`Com observações · ${marked.length}`);
  await observed.click();
  await expect(observed).toHaveAttribute('aria-pressed', 'true');
  const kept = await explorer
    .locator('.tree-file-row .tree-item')
    .evaluateAll((items) => items.map((item) => item.getAttribute('title')).sort());
  expect(kept).toEqual(marked);

  // "Filtros · 2": the number, hidden from screen readers in the label, is in the button's name.
  const filters = page.locator('.dock-tools .map-filter-button');
  await expect(filters).toHaveAccessibleName('Filtros do mapa');
  await expect(filters.locator('.tool-count')).toHaveCount(0);
  const file = model.nodes.find((node: { kind: string }) => node.kind === 'entry').path;
  await page.evaluate(
    (files) =>
      localStorage.setItem(
        'aae-map-filters',
        JSON.stringify(
          ['um', 'dois'].map((name) => ({
            id: name,
            name,
            files,
            kind: 'connections',
            direction: 'both',
          })),
        ),
      ),
    [file],
  );
  await page.reload();
  await expect(filters).toHaveText('Filtros · 2');
  await expect(filters).toHaveAccessibleName('Filtros do mapa · 2');
  await page.evaluate(() => localStorage.removeItem('aae-map-filters'));
  await close();
});

test('Summary: a symbolic link is listed, but no count of files takes it, and the class filter leaves it out', async ({
  page,
}) => {
  const root = linked();
  const close = await openOnly(page, [root]);
  await page.goto('/');
  await enterProject(page, 'vinculos');
  const explorer = page.locator('.explorer');
  expect(await scanCounts(page)).toMatchObject({ listed: 2, read: 2 });
  const classes = explorer.getByLabel('Classe dos arquivos');
  await expect(classes.locator('option')).toHaveText([
    'Todos · 2',
    'Instruções · 1',
    'Memória · 0',
    'Skills · 0',
    'Agentes · 0',
    'Manifestos · 0',
    'Outros · 1',
  ]);
  // Without a filter the tree lists the link; with "Outros · 1", the one file the count says.
  const closed = explorer.locator('.tree-directory-toggle[aria-expanded="false"]');
  for (let turn = 0; turn < 20 && (await closed.count()); turn++) await closed.first().click();
  await expect(closed).toHaveCount(0);
  const listed = () =>
    explorer
      .locator('.tree-file-row .tree-item')
      .evaluateAll((items) => items.map((item) => item.getAttribute('title')).sort());
  expect(await listed()).toEqual(
    [join(root, 'AGENTS.md'), join(root, 'docs', 'atalho.md'), join(root, 'docs', 'b.md')].sort(),
  );
  const header = page.locator('.structure-summary').first();
  // No link in the root: the Summary does not name any, and the header of the Structure says nothing.
  await expect(header).toHaveText('');
  expect((await folderSummary(page)).kinds).toBe('1 pasta · 1 arquivo');
  await classes.selectOption('other');
  await expect.poll(listed).toEqual([join(root, 'docs', 'b.md')]);
  await expect(header).toHaveText('Filtro de classe: 1 arquivo nesta pasta e nas subpastas (de 2)');
  await classes.selectOption('');
  await expect.poll(listed).toHaveLength(3);
  // The folder with the link: one file, and the link apart, as the Summary names it.
  await page.locator('.structure-open', { hasText: /^docs$/ }).click();
  await expect(header).toHaveText('');
  await openSummary(page, 'scan');
  await expect(summaryRow(page, 'symlinks').locator('.summary-number')).toHaveText('1');
  await openSummary(page, 'references');
  await expect(summaryRow(page, 'items').locator('.summary-detail')).toHaveText(
    '0 pastas · 1 arquivo · 1 link simbólico',
  );
  await closeSummary(page);
  // The card of the folder in the map of the root counts the same file.
  await page.locator('.structure-up').click();
  await showMap(page);
  const card = page.locator('.react-flow__node-file', {
    has: page.locator(`strong[title="${join(root, 'docs')}"]`),
  });
  await expect(card.locator('.item-facts')).toHaveText('1 arquivo');
  await close();
});

/**
 * A project with what Claude Code and AGENTS.md load: CLAUDE.md with two imports, a local memory, a rule
 * always loaded and one with `paths:`, two skills, an agent, a command, three hooks with a script (one of
 * them missing, one without permission to execute), and files of other types.
 */
function harnessProject(name = 'orion') {
  const root = join(mkdtempSync(join(tmpdir(), 'aae-summary-harness-')), name);
  writeTree(root, {
    'CLAUDE.md':
      '# Orion\n\n@AGENTS.md\n@docs/glossario.md\n\nLeia [a arquitetura](docs/arquitetura.md).\n',
    'CLAUDE.local.md': 'Notas locais. Veja [o roteiro](docs/roteiro.md).\n',
    'AGENTS.md':
      '# Agentes\n\nVeja [convenções](docs/convencoes.md).\nQuebrado: [plano](docs/plano-antigo.md).\n',
    '.claude/rules/estilo.md': '# Estilo\nSiga [convenções](../../docs/convencoes.md).\n',
    '.claude/rules/cobranca.md':
      '---\npaths: times/cobranca/**\n---\n# Cobrança\nVeja [o time](../../times/cobranca/AGENTS.md).\n',
    '.claude/skills/lancar/SKILL.md':
      '---\nname: lancar\ndescription: Lança uma versão.\n---\nPassos no [roteiro](../../../docs/roteiro.md).\n',
    '.claude/skills/triagem/SKILL.md':
      '---\nname: triagem\ndescription: Triagem.\n---\nVeja [o suporte](../../../times/suporte/AGENTS.md).\n',
    '.claude/agents/revisor.md':
      '---\nname: revisor\ndescription: Revisa.\n---\nSiga [convenções](../../docs/convencoes.md).\n',
    '.claude/commands/enviar.md': 'Rode a [skill](../skills/lancar/SKILL.md).\n',
    '.claude/settings.json': JSON.stringify({
      hooks: {
        PreToolUse: [
          {
            matcher: 'Bash',
            hooks: [{ type: 'command', command: '$CLAUDE_PROJECT_DIR/.claude/hooks/guarda.sh' }],
          },
        ],
        PostToolUse: [
          {
            matcher: 'Edit|Write',
            hooks: [{ type: 'command', command: '$CLAUDE_PROJECT_DIR/.claude/hooks/formata.sh' }],
          },
        ],
        SessionStart: [{ hooks: [{ type: 'command', command: 'bash .claude/hooks/falta.sh' }] }],
      },
    }),
    '.claude/hooks/guarda.sh': '#!/bin/sh\nexit 0\n',
    '.claude/hooks/formata.sh': '#!/bin/sh\nexit 0\n',
    'docs/arquitetura.md': '# Arquitetura\nVeja [convenções](convencoes.md).\n',
    'docs/convencoes.md': '# Convenções\n',
    'docs/roteiro.md': '# Roteiro\n',
    'docs/glossario.md': '# Glossário\n',
    'times/cobranca/AGENTS.md': '# Cobrança\nVeja [a raiz](../../AGENTS.md).\n',
    'times/suporte/AGENTS.md': '# Suporte\n',
    'assets/logo.png': 'png',
    'scripts/a.ts': 'export const a = 1;\n',
  });
  chmodSync(join(root, '.claude/hooks/guarda.sh'), 0o755);
  chmodSync(join(root, '.claude/hooks/formata.sh'), 0o644);
  return root;
}

test('Summary: Loaded and References of a project with Claude Code and AGENTS.md, each number checked against the API', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const root = harnessProject();
  const close = await openOnly(page, [root]);
  await page.goto('/');
  const model = await workspace(page);
  const at = (relative: string) => join(root, relative);
  const bytes = (path: string) =>
    model.nodes.find((node: { id: string }) => node.id === path).bytes as number;
  await enterProject(page, 'orion');

  // Loaded: from the files of the project; what Claude Code loads always, with the rule or the import.
  await openSummary(page, 'loaded');
  const panel = page.getByRole('dialog', { name: 'Resumo · orion' });
  await expect(panel.locator('.summary-meta')).toHaveText('Dos arquivos de orion');
  const always = model.alwaysLoaded[root]['claude-code'];
  expect(always.files.map((file: { node: string }) => file.node)).toEqual([
    at('CLAUDE.md'),
    at('CLAUDE.local.md'),
    at('.claude/rules/estilo.md'),
    at('AGENTS.md'),
    at('docs/glossario.md'),
  ]);
  const block = (id: string) => panel.locator(`[data-block="${id}"]`);
  const total = always.files.reduce(
    (sum: number, file: { node: string }) => sum + bytes(file.node),
    0,
  );
  expect(total).toBeLessThan(1024);
  await expect(block('claude-code-always').locator('.summary-heading')).toHaveText(
    `Claude Code · sempre5 arquivos${total} B`,
  );
  await expect(block('claude-code-always').locator('.summary-row')).toHaveText(
    [
      ['CLAUDE.md', 'memória'],
      ['CLAUDE.local.md', 'memória local'],
      ['.claude/rules/estilo.md', 'regra'],
      ['AGENTS.md', 'importado por CLAUDE.md'],
      ['docs/glossario.md', 'importado por CLAUDE.md'],
    ].map(([name, why], index) => `${name}${why}${bytes(always.files[index].node)} B`),
  );
  // On demand: the trigger rules of the conventions, with the files they found.
  const rules = model.stats.conventions.rules.filter(
    (rule: { harness: string; loads: string; files: string[] }) =>
      rule.harness === 'claude-code' && rule.loads === 'trigger' && rule.files.length,
  );
  const count = (name: string) =>
    rules.find((rule: { rule: string }) => rule.rule === name).files.length;
  await expect(block('claude-code-demand').locator('.summary-row')).toHaveText([
    `Skillslancar, triagem${count('skills')}`,
    `Agentesrevisor${count('agents')}`,
    `Comandosenviar${count('commands')}`,
    `Regras com pathscobranca${count('path-rules')}`,
  ]);
  // A list opens under its row, each file a link that selects it.
  const skills = summaryRow(page, 'demand-skills').getByRole('button');
  await expect(skills).toHaveAttribute('aria-expanded', 'false');
  await skills.click();
  await expect(skills).toHaveAttribute('aria-expanded', 'true');
  const nested = block('claude-code-demand').locator('.summary-row.is-nested');
  await expect(nested).toHaveText([
    '.claude/skills/lancar/SKILL.md',
    '.claude/skills/triagem/SKILL.md',
  ]);
  // The hooks with a script: the event and the matcher from the settings, the state from the observations.
  const hooks = model.edges.filter((edge: { kind: string }) => edge.kind === 'hook');
  expect(hooks).toHaveLength(3);
  await expect(block('hooks').locator('.summary-heading')).toHaveText(
    'Claude Code · hooks com script3',
  );
  await expect(block('hooks').locator('.summary-row')).toHaveText([
    'PreToolUse · Bash.claude/hooks/guarda.sh',
    'PostToolUse · Edit|Write.claude/hooks/formata.shsem permissão de execução',
    'SessionStart.claude/hooks/falta.shscript não encontrado',
  ]);
  expect(
    await colorOf(block('hooks').locator('.summary-row').nth(2).locator('.summary-number')),
  ).toBe(await toneColor(page, 'problem'));
  expect(
    await colorOf(block('hooks').locator('.summary-row').nth(1).locator('.summary-number')),
  ).toBe(await toneColor(page, 'warning'));
  // AGENTS.md: the root file always, the nested ones on demand.
  await expect(block('agents-md-always').locator('.summary-heading')).toHaveText(
    `Harnesses do AGENTS.md · sempre1 arquivo${bytes(at('AGENTS.md'))} B`,
  );
  await expect(block('agents-md-demand').locator('.summary-row')).toHaveText([
    'AGENTS.md aninhadostimes/cobranca, times/suporte2',
  ]);
  // A file of the list opens in the inspector, with the same words under its name.
  await block('claude-code-always')
    .getByRole('button', { name: '.claude/rules/estilo.md' })
    .click();
  await expect(page.locator('.inspector h2')).toHaveText('estilo.md');
  await expect(page.locator('.inspector .convention-start')).toHaveText(
    'Carregado pelo Claude Code · sempre',
  );
  // The event of a hook opens its evidence.
  await openSummary(page, 'loaded');
  await block('hooks').getByRole('button', { name: 'SessionStart' }).click();
  await expect(page.locator('.inspector h2')).toHaveText('settings.json');

  // References of the folder .claude: what leaves it and what arrives, as the API's relations say.
  await page.locator('.explorer .tree-item', { hasText: /^\.claude$/ }).click();
  await openSummary(page, 'references');
  await expect(panel.locator('.summary-heading').nth(1)).toHaveText('Na pasta .claude');
  const folder = at('.claude');
  const inside = (path: string) => path.startsWith(`${folder}/`);
  const written = model.edges.filter(
    (edge: { kind: string; origin: string }) => edge.kind !== 'scope' && inside(edge.origin),
  );
  const item = (path: string) => path.slice(folder.length + 1).split('/')[0];
  // A target with no file leaves the folder, as the map's "Ausente" card counts it.
  const real = (path: string) =>
    model.nodes.find((node: { id: string }) => node.id === path)?.kind !== 'unresolved';
  const stays = (edge: { target: string }) => inside(edge.target) && real(edge.target);
  const leave = written.filter((edge: { target: string }) => !stays(edge));
  const stay = written.filter(stays);
  const between = stay.filter(
    (edge: { origin: string; target: string }) => item(edge.origin) !== item(edge.target),
  );
  const arrive = model.edges.filter(
    (edge: { kind: string; origin: string; target: string }) =>
      edge.kind !== 'scope' && !inside(edge.origin) && inside(edge.target),
  );
  const items = model.nodes.filter(
    (node: { id: string }) => inside(node.id) && !node.id.slice(folder.length + 1).includes('/'),
  );
  expect(await rowNumber(page, 'items')).toBe(
    items.filter((node: { kind: string }) => node.kind !== 'unresolved').length,
  );
  expect(await rowNumber(page, 'written-here')).toBe(written.length);
  expect(await rowNumber(page, 'between')).toBe(between.length);
  expect(await rowNumber(page, 'inside')).toBe(stay.length - between.length);
  expect(await rowNumber(page, 'leave')).toBe(leave.length);
  expect(await rowNumber(page, 'arrive')).toBe(arrive.length);
  expect(leave.length).toBeGreaterThan(0);
  // The list of those that leave: source, line and target, each a link.
  const toggle = summaryRow(page, 'leave').getByRole('button');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(panel.locator('[data-row^="edge-"]')).toHaveCount(leave.length);
  // The project's block: the references written in it, and the targets not found.
  expect(await rowNumber(page, 'written')).toBe(
    model.edges.filter((edge: { kind: string }) => edge.kind !== 'scope').length,
  );
  expect(await rowNumber(page, 'unresolved')).toBe(
    model.nodes.filter((node: { kind: string }) => node.kind === 'unresolved').length,
  );
  await close();
  expect(errors).toEqual([]);
});

test('Summary: Loaded of a project with no instructions at its root says so of the root only, and lists the folders below with their own, each a link to it', async ({
  page,
}) => {
  const root = join(mkdtempSync(join(tmpdir(), 'aae-summary-own-')), 'grupo');
  writeTree(root, {
    'README.md': '# Grupo\n[Um](um/CLAUDE.md)\n',
    'um/CLAUDE.md': '# Um\n',
    'um/.claude/skills/k/SKILL.md': '---\nname: k\ndescription: K.\n---\n',
    'um/.claude/agents/CLAUDE.md': '# Not an instruction of a folder\n',
    'dois/AGENTS.md': '# Dois\n',
    'tres/.claude/settings.json': '{}',
    'notas/x.md': '# X\n',
  });
  const close = await openOnly(page, [root]);
  await page.goto('/');
  await enterProject(page, 'grupo');
  const content = await openSummary(page, 'loaded');
  await expect(content.locator('.summary-empty')).toHaveText(
    'Nenhum CLAUDE.md, pasta .claude, AGENTS.md ou plugin na raiz de grupo.',
  );
  await expect(content.locator('.summary-heading')).toHaveText(['Pastas com instruções próprias3']);
  await expect(content.locator('.summary-row')).toHaveText([
    'doisAGENTS.md',
    'tres.claude',
    'umCLAUDE.md · .claude',
  ]);
  await content.locator('.summary-row').filter({ hasText: /^um/ }).getByRole('button').click();
  await expect(page.locator('.breadcrumbs [aria-current="location"]')).toHaveText('um');
  await close();
});

test('Summary: Loaded of a project of subprojects with hooks and nothing at its root says so of the root, lists the folders with their own instructions, and then the hooks by folder', async ({
  page,
}) => {
  const root = join(mkdtempSync(join(tmpdir(), 'aae-summary-own-hooks-')), 'mono');
  const hook = (command: string) =>
    JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command }] }] } });
  writeTree(root, {
    'docs/guia.md': '# Guia\n',
    'apps/web/CLAUDE.md': '# Web\n',
    'apps/web/.claude/settings.json': hook('python3 .claude/hooks/fim.py'),
    'apps/web/.claude/hooks/fim.py': 'print(1)\n',
    'apps/api/AGENTS.md': '# Api\n',
    'apps/api/.claude/settings.json': hook('bash .claude/hooks/lint.sh'),
    'apps/api/.claude/hooks/lint.sh': 'exit 0\n',
  });
  const close = await openOnly(page, [root]);
  await page.goto('/');
  await enterProject(page, 'mono');
  const content = await openSummary(page, 'loaded');
  await expect(content.locator('.summary-empty')).toHaveText(
    'Nenhum CLAUDE.md, pasta .claude, AGENTS.md ou plugin na raiz de mono.',
  );
  await expect(content.locator('.summary-heading > span:first-child')).toHaveText([
    'Pastas com instruções próprias',
    'Claude Code · hooks com script',
  ]);
  await expect(content.locator('[data-block="own-instructions"] .summary-row')).toHaveText([
    'apps/apiAGENTS.md · .claude',
    'apps/webCLAUDE.md · .claude',
  ]);
  await expect(content.locator('[data-block="hooks"] .summary-row:not(.is-nested)')).toHaveText([
    'apps/api1',
    'apps/web1',
  ]);
  // With a CLAUDE.md at the root, the root has a harness: no sentence and no list.
  writeTree(root, { 'CLAUDE.md': '# Mono\n' });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Reler projetos', exact: true }).click();
  await openSummary(page, 'loaded');
  await expect(content.locator('[data-block="claude-code-always"]')).toBeVisible();
  await expect(content.locator('.summary-empty')).toHaveCount(0);
  await expect(content.locator('[data-block="own-instructions"]')).toHaveCount(0);
  await close();
});

test('Summary: with a nested project open, the parent keeps out its files in Loaded as in Scan, and the heading of the folder names it', async ({
  page,
}) => {
  const root = join(mkdtempSync(join(tmpdir(), 'aae-summary-nested-')), 'pai');
  writeTree(root, {
    'CLAUDE.md': '# Pai\n[Docs](docs/CLAUDE.md)\n',
    'docs/CLAUDE.md': '# Docs\n',
    'filho/CLAUDE.md': '# Filho\n[A](a.md) [B](b.md)\n',
    'filho/a.md': '# A\n',
    'filho/b.md': '# B\n',
  });
  const close = await openOnly(page, [root, join(root, 'filho')]);
  await page.goto('/');
  await enterProject(page, 'pai');
  // Loaded of pai: the nested CLAUDE.md of docs, not the one of filho, which is the memory of its own project.
  let content = await openSummary(page, 'loaded');
  await expect(summaryRow(page, 'demand-nested-memory').locator('.summary-detail')).toHaveText(
    'docs',
  );
  await expect(summaryRow(page, 'demand-nested-memory').locator('.summary-number')).toHaveText('1');
  await expect(content).not.toContainText('filho/.');
  // Scan of pai: CLAUDE.md and docs/CLAUDE.md.
  expect((await scanCounts(page)).listed).toBe(2);
  // References: the project's block counts pai's reference; the folder's sums filho's two too, and says so.
  content = await openSummary(page, 'references');
  await expect(content.locator('.summary-heading > span:first-child')).toHaveText([
    'No projeto pai',
    'Na pasta raiz de pai, com o projeto filho',
  ]);
  await expect(summaryRow(page, 'written').locator('.summary-number')).toHaveText('1');
  await expect(summaryRow(page, 'written-here').locator('.summary-number')).toHaveText('3');
  await closeSummary(page);
  await close();
});

test('Summary: Loaded of every project, project by project: each block named with its project, the hooks and the plugins included, each heading the name of its own region', async ({
  page,
}) => {
  const first = harnessProject('orion');
  const second = harnessProject('vega');
  writeTree(second, {
    'plug/.claude-plugin/plugin.json': '{"name": "plug"}',
    'plug/skills/p1/SKILL.md': '---\nname: p1\ndescription: P1.\n---\n',
  });
  const close = await openOnly(page, [first, second]);
  await page.goto('/');
  const content = await openSummary(page, 'loaded');
  await expect(page.getByRole('dialog', { name: 'Resumo · todos os projetos' })).toBeVisible();
  const headings = content.locator('.summary-heading > span:first-child');
  await expect(headings).toHaveText([
    'orion · Claude Code · sempre',
    'orion · Claude Code · sob demanda',
    'orion · Claude Code · hooks com script',
    'orion · Harnesses do AGENTS.md · sempre',
    'orion · Harnesses do AGENTS.md · sob demanda',
    'vega · Claude Code · sempre',
    'vega · Claude Code · sob demanda',
    'vega · Claude Code · hooks com script',
    'vega · Plugin plug · sob demanda',
    'vega · Harnesses do AGENTS.md · sempre',
    'vega · Harnesses do AGENTS.md · sob demanda',
  ]);
  // Each hook under its project, with the path from it.
  await expect(
    content.locator('[data-block="hooks"]').nth(1).locator('.summary-detail'),
  ).toHaveText([
    '',
    'vega/.claude/hooks/guarda.sh',
    'vega/.claude/hooks/formata.sh',
    'vega/.claude/hooks/falta.sh',
  ]);
  // Every id once, and each region named by its own heading.
  const ids = await content.locator('[id]').evaluateAll((items) => items.map((item) => item.id));
  expect(new Set(ids).size).toBe(ids.length);
  const regions = content.getByRole('region');
  await expect(regions).toHaveCount(11);
  for (const [index, heading] of (await headings.allTextContents()).entries())
    await expect(regions.nth(index)).toHaveAccessibleName(heading);
  await close();
});

/** A project of subprojects, each with its settings: 2 hooks at the root, 3 in A and 2 in B. */
function subprojects() {
  const root = join(mkdtempSync(join(tmpdir(), 'aae-summary-hooks-')), 'monorepo');
  const groups: [string, string[]][] = [
    ['', ['guard', 'start']],
    ['A/', ['lint', 'format', 'notify']],
    ['B/', ['check', 'env']],
  ];
  const settings = (names: string[]) =>
    JSON.stringify({
      hooks: {
        PreToolUse: names.map((name) => ({
          matcher: name,
          hooks: [{ type: 'command', command: `bash .claude/hooks/${name}.sh` }],
        })),
      },
    });
  writeTree(root, {
    'CLAUDE.md': '# Monorepo\n',
    'A/CLAUDE.md': '# A\n',
    'B/CLAUDE.md': '# B\n',
    ...Object.fromEntries(
      groups.flatMap(([folder, names]) => [
        [`${folder}.claude/settings.json`, settings(names)],
        ...names.map((name) => [`${folder}.claude/hooks/${name}.sh`, '#!/bin/sh\nexit 0\n']),
      ]),
    ),
  });
  return root;
}

test('Summary: Loaded groups the hooks by the folder whose settings declare them, the root first, each group with its count and its settings in the tooltip; with one folder, the list alone', async ({
  page,
}) => {
  const root = subprojects();
  const other = harnessProject('vega');
  const close = await openOnly(page, [root, other]);
  await page.goto('/');
  await enterProject(page, 'monorepo');
  const content = await openSummary(page, 'loaded');
  const hooks = content.locator('[data-block="hooks"]');
  await expect(hooks.locator('.summary-heading')).toHaveText('Claude Code · hooks com script7');
  await expect(hooks.locator('.summary-row')).toHaveText([
    'Na raiz2',
    'PreToolUse · guard.claude/hooks/guard.sh',
    'PreToolUse · start.claude/hooks/start.sh',
    'A3',
    'PreToolUse · lintA/.claude/hooks/lint.sh',
    'PreToolUse · formatA/.claude/hooks/format.sh',
    'PreToolUse · notifyA/.claude/hooks/notify.sh',
    'B2',
    'PreToolUse · checkB/.claude/hooks/check.sh',
    'PreToolUse · envB/.claude/hooks/env.sh',
  ]);
  // The rows of a group are plain facts: its name, its count and, in the tooltip, the settings that declare
  // its hooks; the hooks are under it.
  for (const [key, file] of [
    [root, '.claude/settings.json'],
    [join(root, 'A'), 'A/.claude/settings.json'],
    [join(root, 'B'), 'B/.claude/settings.json'],
  ]) {
    const group = summaryRow(page, `hooks-in-${key}`);
    await expect(group).not.toHaveClass(/is-nested/);
    await expect(group.locator('[title]').first()).toHaveAttribute('title', join(root, file));
    await expect(group.getByRole('button')).toHaveCount(0);
  }
  await expect(hooks.locator('.summary-row.is-nested')).toHaveCount(7);
  await page.screenshot({ path: test.info().outputPath('hooks-by-folder.png') });
  // Every project: inside the block of each one; vega's hooks are all at its root, so its list stays plain.
  await closeSummary(page);
  await page.getByRole('button', { name: 'Início', exact: true }).click();
  await openSummary(page, 'loaded');
  await expect(page.getByRole('dialog', { name: 'Resumo · todos os projetos' })).toBeVisible();
  const blocks = content.locator('[data-block="hooks"]');
  await expect(blocks.locator('.summary-heading > span:first-child')).toHaveText([
    'monorepo · Claude Code · hooks com script',
    'vega · Claude Code · hooks com script',
  ]);
  await expect(blocks.nth(0).locator('.summary-row:not(.is-nested) .summary-name')).toHaveText([
    'Na raiz',
    'monorepo/A',
    'monorepo/B',
  ]);
  await expect(blocks.nth(1).locator('.summary-row.is-nested')).toHaveCount(0);
  await expect(blocks.nth(1).locator('.summary-row')).toHaveCount(3);
  await closeSummary(page);
  await close();
});

test('Home: an observation without a file (the cap of relations) stays out of the rows, is said once after the count of open projects and opens the Audit of all projects at its line; a marker then opens its own level', async ({
  page,
}) => {
  const capped = overCap(true);
  // A missing target: a problem in the files of the other project, where the Audit would open by itself.
  const other = whole();
  const close = await openOnly(page, [capped, other]);
  await page.goto('/');
  const model = await workspace(page);
  const cap = model.issues.filter((item: { code: string; node: string | null }) => !item.node);
  expect(cap.map((item: { code: string }) => item.code)).toEqual(['limit']);
  const audit = page.locator('.dock-tools').getByRole('button', { name: 'Auditoria', exact: true });
  await expect(audit.locator('.tool-count')).toHaveText(' · 3');
  // The rows count only what is in the files of each project: the cap is in none of them.
  const marker = (path: string) =>
    page.locator(`.home-row[data-project="${path}"] .observation-marker`);
  await expect(page.locator(`.home-row[data-project="${other}"]`)).toBeVisible();
  await expect(marker(capped)).toHaveText('1');
  await expect(marker(capped)).toHaveAttribute(
    'aria-label',
    /^1 aviso nos arquivos deste projeto: limite de leitura\b/,
  );
  await expect(marker(other)).toHaveText('1');
  await expect(marker(other)).toHaveAttribute(
    'aria-label',
    /^1 problema nos arquivos deste projeto/,
  );
  // The header says it once: a text button in the warning colour, with the numbers of the Summary.
  const header = page.locator('.home-list .structure-summary');
  await expect(header).toHaveText('2 projetos abertos · limite de relações atingido');
  const link = header.getByRole('button', {
    name: 'Limite de relações atingido. Abrir a Auditoria com todos os projetos',
    exact: true,
  });
  const { omitted, max } = model.stats.relations;
  expect(omitted).toBeGreaterThan(0);
  const number = (value: number) => new Intl.NumberFormat('pt-BR').format(value);
  await expect(link).toHaveAttribute(
    'title',
    `${number(omitted)} relações deixadas de fora · limite de ${number(max)} relações`,
  );
  expect(await colorOf(link)).toBe(await toneColor(page, 'warning'));
  await expect(link).toHaveCSS('text-decoration-line', 'underline');
  // Its 24 px target leaves the header with the height of a row.
  expect((await link.boundingBox())!.height).toBe(24);
  expect((await page.locator('.home-list .structure-columns').boundingBox())!.height).toBe(
    (await page.locator(`.home-row[data-project="${other}"]`).boundingBox())!.height,
  );
  // Without a chosen level the Audit opens on Problems; the click opens it on Warnings, at the cap's line:
  // its group, under "Todos os projetos" and after the file of the large text, open, in view, with the focus.
  await link.click();
  await expect(page.getByLabel('Projeto da auditoria')).toHaveValue('');
  await expect(auditTab(page, 'Avisos')).toHaveAttribute('aria-selected', 'true');
  await expect(auditTab(page, 'Avisos')).toHaveText(/^Avisos\s*2$/);
  await expect(auditTab(page, 'Problemas')).toHaveText(/^Problemas\s*1$/);
  await expect(page.locator('.audit-project strong')).toHaveText(['teto', 'Todos os projetos']);
  const heads = page.locator('.audit-file-group .observation-group-head');
  await expect(heads).toHaveText([/^docs\/grande\.md\s*· 1$/, /^Sem arquivo de origem\s*· 1$/]);
  await expect(heads.nth(1)).toHaveAttribute('aria-expanded', 'true');
  const row = page.locator(`[data-audit-id="${cap[0].id}"]`);
  await expect(row).toBeInViewport();
  await expect(row.locator('.file-observation-open')).toBeFocused();
  // Taken once: with the group closed by the user, going to another tool and back, or closing and reopening
  // the Audit by its button, leaves the Audit as the user left it and the focus on the button.
  await heads.nth(1).click();
  await expect(heads.nth(1)).toHaveAttribute('aria-expanded', 'false');
  await page.locator('.dock-tools').getByRole('button', { name: 'Caminho', exact: true }).click();
  await expect(page.locator('.audit-observations')).toHaveCount(0);
  await audit.click();
  await expect(auditTab(page, 'Avisos')).toHaveAttribute('aria-selected', 'true');
  await expect(heads.nth(1)).toHaveAttribute('aria-expanded', 'false');
  await expect(audit).toBeFocused();
  await audit.click();
  await expect(page.locator('.audit-observations')).toHaveCount(0);
  await audit.click();
  await expect(heads.nth(1)).toHaveAttribute('aria-expanded', 'false');
  await expect(audit).toBeFocused();
  // The marker of a project opens its own level, not the one the cap left: the problem it counts is listed.
  await marker(other).click();
  await expect(page.getByLabel('Projeto da auditoria')).toHaveValue(other);
  await expect(auditTab(page, 'Problemas')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.audit-observations')).toContainText('falta.md');
  await marker(capped).click();
  await expect(page.getByLabel('Projeto da auditoria')).toHaveValue(capped);
  await expect(auditTab(page, 'Avisos')).toHaveAttribute('aria-selected', 'true');
  // The rest of the Audit as it is: the project filter keeps the cap in each project.
  await page.getByLabel('Projeto da auditoria').selectOption(other);
  await expect(auditTab(page, 'Avisos')).toHaveText(/^Avisos\s*1$/);
  await page.evaluate(() => localStorage.setItem('aae-lang', 'en'));
  await page.reload();
  await expect(header).toHaveText('2 open projects · relation limit reached');
  await expect(
    header.getByRole('button', {
      name: 'Relation limit reached. Open the Audit with all projects',
      exact: true,
    }),
  ).toHaveAttribute(
    'title',
    `${omitted.toLocaleString('en-US')} relations left out · limit of ${max.toLocaleString('en-US')} relations`,
  );
  await close();
});

test('Home: with one project, the cap is reached by the keyboard (Tab and Enter) and opens its group in the Audit, with the focus on its line', async ({
  page,
}) => {
  const capped = overCap(true);
  const close = await openOnly(page, [capped]);
  await page.goto('/');
  const model = await workspace(page);
  const cap = model.issues.find((item: { node: string | null }) => !item.node);
  const header = page.locator('.home-list .structure-summary');
  await expect(header).toHaveText('1 projeto aberto · limite de relações atingido');
  const link = header.getByRole('button', {
    name: 'Limite de relações atingido. Abrir a Auditoria com todos os projetos',
    exact: true,
  });
  await page.getByRole('button', { name: 'Nova arquitetura', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(auditTab(page, 'Avisos')).toHaveAttribute('aria-selected', 'true');
  const heads = page.locator('.audit-file-group .observation-group-head');
  // The file of the large text comes first and opens by itself; the cap's group opens for the request.
  await expect(heads).toHaveText([/^docs\/grande\.md\s*· 1$/, /^Sem arquivo de origem\s*· 1$/]);
  await expect(heads.nth(1)).toHaveAttribute('aria-expanded', 'true');
  const row = page.locator(`[data-audit-id="${cap.id}"]`);
  await expect(row).toBeInViewport();
  await expect(row.locator('.file-observation-open')).toBeFocused();
  await close();
});

test('Summary: during a scan the bar says so, and nothing after a whole one; with editing on, the Summary says the mode', async ({
  page,
}) => {
  const root = whole();
  const close = await openOnly(page, [root]);
  await page.goto('/');
  const status = page.locator('.status-bar');
  await expect(summaryTool(page)).toBeVisible();
  await expect(status).toHaveText('');
  await page.route('**/api/refresh', async (route) => {
    await new Promise((done) => setTimeout(done, 800));
    await route.continue();
  });
  await page.getByRole('button', { name: 'Reler projetos', exact: true }).click();
  await expect(status.locator('.status-scanning')).toHaveText('Lendo arquivos…');
  await expect(status.locator('.status-scanning')).toHaveCount(0);
  await expect(partialStatus(page)).toHaveCount(0);
  await page.unrouteAll();
  const headers = await sessionHeaders(page);
  await page.request.post('/api/edit/enable', { headers, data: { root } });
  await page.reload();
  await expect(page.locator('.status-bar [data-key="editing"]')).toHaveText(
    'Edição ligada: inteiro',
  );
  await openSummary(page, 'scan');
  await expect(page.locator('.summary-meta')).toHaveText(
    /^Leitura de hoje, \d{2}:\d{2} · 1 projeto aberto · edição ligada$/,
  );
  await closeSummary(page);
  await page.request.post('/api/edit/disable', { headers, data: { root } });
  await close();
});

/**
 * The right side of the bottom bar, laid out: each part with its box and whether it is out of the line, the
 * boxes of the tools and of the bar, the gap, and the project's name in "Editing on".
 */
const footerLayout = (page: Page) =>
  page.evaluate(() => {
    const box = (element: Element) => {
      const { left, right, width } = element.getBoundingClientRect();
      return { left, right, width };
    };
    const footer = document.querySelector('.app-footer')!;
    const bar = footer.querySelector('.status-bar')!;
    const name = bar.querySelector<HTMLElement>('.status-editing-name');
    const out = (element: Element) => !!element.closest('[data-hidden]');
    return {
      // The end of the footer's line: below 1024 px the window lays the app out at 700 px at least.
      end: footer.getBoundingClientRect().right - parseFloat(getComputedStyle(footer).paddingRight),
      room: bar.clientWidth,
      gap: parseFloat(getComputedStyle(bar).columnGap),
      tools: box(footer.querySelector('.dock-tools')!),
      parts: [...bar.children]
        .filter((child) => getComputedStyle(child).position !== 'fixed' || out(child))
        .map((child) => ({
          key: child.getAttribute('data-key') ?? child.id,
          out: out(child),
          text: (child as HTMLElement).innerText.replaceAll('\n', ''),
          ...box(child),
        })),
      // Every element on the line whose text runs past its own box.
      cut: [...bar.querySelectorAll<HTMLElement>('*')]
        .filter((element) => !out(element) && element.scrollWidth > element.clientWidth + 0.5)
        .map((element) => element.className),
      name: name && {
        whole: name.scrollWidth,
        shown: name.clientWidth,
        em: parseFloat(getComputedStyle(name).fontSize),
        ellipsis: getComputedStyle(name).textOverflow,
        title: name.closest('button')!.title,
      },
    };
  });

/**
 * Checks the bottom bar once it is still: nothing of its right side reaches the tools or leaves the line,
 * the line and column leave before "Editing on", only the project's name is cut (with an
 * ellipsis, whole in the tooltip, and not below 5em while the cursor is on the line), and nothing left
 * that would fit. Returns what left, and whether the name is cut.
 */
async function checkFooter(page: Page, label: string, project: string, shot = true) {
  let last = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await footerLayout(page));
      const same = now === last;
      last = now;
      return same;
    })
    .toBe(true);
  const fit = await footerLayout(page);
  const shown = fit.parts.filter((part) => !part.out);
  for (const part of shown) {
    expect(part.left, `${label}: ${part.key} over the tools`).toBeGreaterThanOrEqual(
      fit.tools.right,
    );
    expect(part.right, `${label}: ${part.key} off the line`).toBeLessThanOrEqual(fit.end + 0.5);
  }
  for (const [a, b] of shown.slice(1).map((part, index) => [shown[index], part]))
    expect(a.right, `${label}: ${a.key} over ${b.key}`).toBeLessThanOrEqual(b.left);
  const out = fit.parts.filter((part) => part.out).map((part) => part.key);
  if (out.includes('editing'))
    expect(
      shown.map((part) => part.key),
      label,
    ).not.toContain('cursor');
  expect(
    fit.cut.filter((className) => className !== 'status-editing-name'),
    label,
  ).toEqual([]);
  const editing = shown.find((part) => part.key === 'editing');
  const cut = !!editing && !!fit.name && fit.name.whole > fit.name.shown;
  if (editing && fit.name) {
    expect(editing.text, label).toMatch(
      /^(Edição ligada|Editing on): .* · (1 não gravado|1 unsaved)$/,
    );
    if (cut) {
      expect(fit.name.ellipsis, label).toBe('ellipsis');
      expect(fit.name.title, label).toContain(project);
      if (!out.includes('cursor'))
        expect(fit.name.shown, label).toBeGreaterThanOrEqual(5 * fit.name.em - 1);
    } else expect(fit.name.title, label).not.toContain(project);
  }
  // The part that would come back first does not fit in what is free (the name given down to 5em).
  const back = ['editing', 'cursor'].find((key) => out.includes(key));
  if (back) {
    const free =
      fit.room -
      shown.reduce((sum, part) => sum + part.width, 0) -
      (shown.length - 1) * fit.gap +
      (cut && fit.name ? fit.name.shown - 5 * fit.name.em : 0);
    const width = fit.parts.find((part) => part.key === back)!.width;
    expect(width + fit.gap, `${label}: ${back} left with room for it`).toBeGreaterThan(free);
  }
  if (shot) await page.screenshot({ path: test.info().outputPath(`bottom-bar ${label}.png`) });
  return { out, cut };
}

test('bottom bar: with a long project name, editing on and the cursor, in the Map and the Structure, the right side never reaches the tools, from 600 to 1512 px and in both languages', async ({
  page,
}) => {
  test.setTimeout(240000);
  // Changing the language reloads the page with a draft.
  page.on('dialog', (dialog) => void dialog.accept());
  const name = 'customer-support-agent-knowledge-base-and-runbooks-2026';
  const root = join(mkdtempSync(join(tmpdir(), 'aae-status-long-')), name);
  writeTree(root, {
    'AGENTS.md':
      '# Entrada\n[Nota](nota.md)\nUma linha comprida, para que a coluna do cursor tenha dois dígitos.\n',
    'nota.md': '# Nota\n',
  });
  const close = await openOnly(page, [root]);
  const headers = await sessionHeaders(page);
  await page.request.post('/api/edit/enable', { headers, data: { root } });
  const sizes = [
    { width: 1512, height: 671 },
    { width: 1200, height: 671 },
    { width: 1050, height: 671 },
    { width: 1024, height: 600 },
    { width: 749, height: 396 },
    { width: 600, height: 400 },
  ];
  const seen = new Set<string>();
  const mode = async (map: boolean) => {
    await page
      .locator('#top-view-mode')
      .getByRole('button', { name: map ? /^(Mapa de|Map of) / : /^(Estrutura de|Structure of) / })
      .click();
    // The Map and the Structure have the same tools: there is no Conventions box.
    await expect(page.locator('.app-footer .convention-toggle')).toHaveCount(0);
    await expect(page.locator('.app-footer input[type="checkbox"]')).toHaveCount(0);
  };
  try {
    for (const language of ['pt', 'en']) {
      await page.goto('/');
      await page.evaluate((language) => localStorage.setItem('aae-lang', language), language);
      for (const size of sizes) {
        // Opened at each size, as a person would: a narrow window keeps one side panel at a time.
        await page.setViewportSize(size);
        await page.reload();
        await pickFile(page, join(root, 'AGENTS.md'));
        // Edit ignores a click that ends a double click begun on the search result.
        await still(page);
        await page.waitForTimeout(500);
        await page.locator('.inspector .edit-button').click();
        await page.locator('.inspector .editor-text').click();
        await page.keyboard.press('Control+Home');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('End');
        await page.keyboard.type('!');
        const cursor = page.locator('.status-bar [data-key="cursor"]');
        await expect(cursor).toHaveAttribute('data-key', 'cursor');
        // In the Map and in the Structure.
        for (const map of [true, false]) {
          await mode(map);
          const { out, cut } = await checkFooter(
            page,
            `${language} ${map ? 'map' : 'structure'} ${size.width}`,
            name,
          );
          seen.add([...out, cut ? 'name cut' : ''].filter(Boolean).join(', ') || 'whole');
        }
        if (size.width !== 1512) continue;
        // Tools that leave less and less room (a longer translation, more counts), with the Map: the
        // name shrinks, then the line and column leave, then "Editing on"; the tools stay.
        await mode(true);
        const wider = await page.addStyleTag({ content: '/* tools */' });
        const steps: string[] = [];
        for (let extra = 0; !steps.at(-1)?.startsWith('cursor, editing'); extra += 30) {
          expect(extra, `${language}: "Editing on" never left`).toBeLessThan(1000);
          await wider.evaluate(
            (style, extra) =>
              (style.textContent = `html .app-footer .dock-tools { padding-right: ${extra}px }`),
            extra,
          );
          const { out, cut } = await checkFooter(page, `${language} +${extra}`, name, false);
          const state =
            [...out.sort(), cut ? 'name cut' : ''].filter(Boolean).join(', ') || 'whole';
          if (state !== steps.at(-1)) steps.push(state);
        }
        expect(steps, language).toEqual([
          'whole',
          'name cut',
          'cursor, name cut',
          'cursor, editing',
        ]);
        await wider.evaluate((style) => style.remove());
      }
    }
    // The sizes alone give the name whole and cut: the line and column leave only when the tools take
    // more room, as the steps at 1512 px above check.
    expect([...seen].sort()).toEqual(['name cut', 'whole']);
  } finally {
    await page.request.post('/api/edit/disable', { headers, data: { root } });
    await close();
  }
});

/** The words of the class line in each language, and its widest texts in the fixture of `classLine`. */
const CLASS_LINE = {
  pt: {
    group: 'Filtrar arquivos por classe',
    select: 'Classe dos arquivos',
    observed: /^Com observações/,
    all: 'Todos · 2.927',
    other: 'Outros · 2.926',
    count: 'Com observações · 10',
  },
  en: {
    group: 'Filter files by class',
    select: 'File class',
    observed: /^With observations/,
    all: 'All · 2,927',
    other: 'Other · 2,926',
    count: 'With observations · 10',
  },
};

/**
 * The class line at the explorer's default width with the usual numbers (a four-digit total, a two-digit
 * count): the selector and "With observations" share one line in each state; longer numbers may wrap.
 */
async function classLine(
  page: Page,
  size: { width: number; height: number },
  words: (typeof CLASS_LINE)['pt'],
) {
  const root = join(mkdtempSync(join(tmpdir(), 'aae-status-wide-')), 'grande');
  const files: Record<string, string> = { 'AGENTS.md': '# Entrada\n' };
  for (let index = 0; index < 10; index++)
    files[`notas/n${index}.md`] = `# N\n[Falta](falta-${index}.md)\n`;
  for (let index = 0; index < 2916; index++) files[`dados/d${index}.md`] = '# D\n';
  writeTree(root, files);
  const close = await openOnly(page, [root]);
  await page.goto('/');
  await enterProject(page, 'grande');
  const explorer = page.locator('.explorer');
  if (!(await explorer.isVisible())) await page.keyboard.press('Control+b');
  const line = explorer.getByRole('group', { name: words.group });
  const select = line.getByRole('combobox', { name: words.select });
  const observed = line.getByRole('button', { name: words.observed });
  await expect(observed).toHaveText(words.count);
  await expect.poll(async () => (await explorer.boundingBox())!.x).toBe(0);
  const box = (await explorer.boundingBox())!;
  expect(box.width).toBeCloseTo(Math.min(246, size.width * (size.width < 1024 ? 0.32 : 0.28)), 0);
  const tree = explorer.locator('.explorer-scroll');
  const treeTop = (await tree.boundingBox())!.y;
  const check = async (state: string, shown: string) => {
    await expect(select.locator('option:checked')).toHaveText(shown);
    const [a, b] = [(await select.boundingBox())!, (await observed.boundingBox())!];
    expect(
      Math.abs(a.y + a.height / 2 - (b.y + b.height / 2)),
      `${state}: one line`,
    ).toBeLessThanOrEqual(1);
    expect(b.x + b.width, `${state}: inside the explorer`).toBeLessThanOrEqual(box.x + box.width);
    expect(
      await observed.evaluate((element) => element.scrollWidth <= element.clientWidth),
      `${state}: the button whole`,
    ).toBe(true);
    expect((await tree.boundingBox())!.y, `${state}: the tree stays`).toBe(treeTop);
    // Nothing else in the line: "All" and the button undo each part.
    await expect(line.getByRole('button')).toHaveCount(1);
  };
  await check('no filter', words.all);
  await observed.click();
  await expect(observed).toHaveAttribute('aria-pressed', 'true');
  await check('with observations', words.all);
  await select.selectOption('other');
  await check('a class and with observations', words.other);
  await explorer.screenshot({
    path: test.info().outputPath(`explorer-line-${size.width}-both.png`),
  });
  await observed.click();
  await expect(observed).toHaveAttribute('aria-pressed', 'false');
  await check('a class', words.other);
  await select.selectOption('');
  await check('no filter again', words.all);
  await close();
}

for (const size of [
  { width: 1512, height: 671, scale: 1.25 },
  { width: 749, height: 396, scale: 1 },
])
  test.describe(`in Portuguese at ${size.width}×${size.height}`, () => {
    test.use({
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: size.scale,
    });
    test(`explorer at ${size.width}×${size.height}: the class selector and "Com observações" share one line in each state with the usual numbers (a four-digit total and class, a two-digit count)`, async ({
      page,
    }) => {
      await classLine(page, size, CLASS_LINE.pt);
    });
  });

for (const size of [
  { width: 1512, height: 671, scale: 1.25 },
  { width: 749, height: 396, scale: 1 },
])
  test.describe(`explorer in English at ${size.width}×${size.height}`, () => {
    test.use({
      storageState: newProfile,
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: size.scale,
    });
    test(`explorer at ${size.width}×${size.height}: the class selector and "With observations" share one line in each state with the usual numbers (a four-digit total and class, a two-digit count)`, async ({
      page,
    }) => {
      await classLine(page, size, CLASS_LINE.en);
    });
  });

for (const size of [
  { width: 1512, height: 671, scale: 1.25 },
  { width: 749, height: 396, scale: 1 },
])
  test.describe(`in English at ${size.width}×${size.height}`, () => {
    test.use({
      storageState: { cookies: [], origins: [] },
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: size.scale,
    });
    test(`Summary at ${size.width}×${size.height}: each tab whole, inside the window, readable in both themes`, async ({
      page,
    }) => {
      // A new profile, in English; the first-run tour is marked as seen, as the suite does elsewhere.
      await page.addInitScript(() => localStorage.setItem('aae-tour', 'seen'));
      const root = whole();
      const close = await openOnly(page, [root]);
      for (const theme of ['dark', 'light']) {
        await page.goto('/');
        await page.evaluate((name) => localStorage.setItem('aae-theme', name), theme);
        await page.reload();
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expect(page.locator('html')).toHaveAttribute('lang', 'en');
        // A whole scan: nothing at the right of the bar.
        await expect(partialStatus(page)).toHaveCount(0);
        for (const gone of ['Ready', 'Read-only', 'project', 'files read'])
          await expect(page.locator('.app-footer')).not.toContainText(gone);
        const tool = summaryTool(page);
        await expect(tool).toHaveAccessibleName('Summary');
        await tool.click();
        const panel = page.getByRole('dialog', { name: 'Summary · inteiro' });
        await expect(panel).toBeVisible();
        await expect(panel.getByRole('tab')).toHaveText(['Scan', 'Loaded', 'References']);
        await expect(panel.locator('.summary-meta')).toHaveText(
          /^Scanned today at .+ · 1 project open · read-only$/,
        );
        await expect(panel.locator('.summary-heading')).toHaveText(['Files listed in inteiro2']);
        // A row with zero is left out, except the files not read by a limit.
        await expect(panel.locator('.summary-row .summary-name')).toHaveText([
          'Read for references',
          'Not read',
        ]);
        await expect(panel.locator('.summary-row .summary-number')).toHaveText(['2', '0']);
        const check = async (tab: string) => {
          // Inside the window, with no horizontal scroll of the page.
          const box = (await panel.boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(size.width);
          expect(box.y + box.height).toBeLessThanOrEqual(size.height);
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
          ).toBeLessThanOrEqual(0);
          for (const selector of [
            '[role="tab"][aria-selected="true"]',
            '.summary-meta',
            '.summary-heading',
            '.summary-row .summary-name',
            '.summary-row > .summary-detail',
            '.summary-row .summary-number',
          ]) {
            const element = panel.locator(selector).first();
            if (!(await element.count())) continue;
            expect(await readable(element), `${tab} ${selector} (${theme})`).toBeGreaterThanOrEqual(
              4.5,
            );
          }
          expect(Math.min(...(await textSizes(panel)))).toBeGreaterThanOrEqual(11);
          await page.screenshot({
            path: test.info().outputPath(`summary-${tab}-${size.width}-${theme}.png`),
          });
        };
        await check('scan');
        // Loaded: the AGENTS.md of the project, with its size.
        await panel.getByRole('tab', { name: 'Loaded', exact: true }).click();
        await expect(panel.locator('.summary-heading')).toHaveText([
          /^AGENTS\.md harnesses · always1 file\d+ B$/,
        ]);
        await expect(panel.locator('.summary-row')).toHaveText([/^AGENTS\.mdinstructions\d+ B$/]);
        await check('loaded');
        await panel.getByRole('tab', { name: 'References', exact: true }).click();
        await expect(summaryRow(page, 'written').locator('.summary-number')).toHaveText('2');
        await expect(summaryRow(page, 'unresolved').locator('.summary-number')).toHaveText('1');
        await expect(summaryRow(page, 'unresolved').locator('.summary-detail')).toHaveText(
          'written target with no file',
        );
        await check('references');
        await panel.getByRole('tab', { name: 'References', exact: true }).focus();
        await page.keyboard.press('Escape');
        await expect(panel).toHaveCount(0);
        await expect(tool).toBeFocused();
      }
      await close();
    });
  });
