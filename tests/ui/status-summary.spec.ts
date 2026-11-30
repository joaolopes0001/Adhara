import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { auditTab } from './audit-list';
import { pickFile, still } from './edit-helpers';
import {
  ALERT_ICONS,
  colorOf,
  enterProject,
  newProfile,
  openOnly,
  openStatus,
  readable,
  sessionHeaders,
  showMap,
  statusRow,
  statusTrigger,
  toneColor,
  writeTree,
} from './helpers';

// The right side of the bottom bar is one trigger with the coverage ("26 de 26 arquivos lidos", in the
// warning colour when the scan is partial), which opens the scan summary: when and in which mode, then each
// number once with its base. The causes of a partial scan and the targets not found open the Audit.
// The tools count in one format ("Auditoria · 5"), and the explorer and the
// Structure count with the bases of the summary.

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

/**
 * The quantities on the screen of the bar, the open summary and the Structure's header, as "number word"
 * keys (the first number and the stem of the last word): "37 de 39 arquivos lidos" is 37:lido.
 */
async function quantities(page: Page) {
  const parts = await page.evaluate(() => {
    const found: string[] = [];
    for (const tool of document.querySelectorAll('.dock-tools > button')) {
      const count = tool.querySelector('.tool-count');
      if (count) found.push(`${count.textContent!.replace('·', '').trim()} ${tool.ariaLabel}`);
    }
    found.push(document.querySelector('#status-summary-button')!.textContent!);
    for (const lead of document.querySelectorAll('#status-summary .status-summary-lead'))
      found.push(lead.textContent!);
    found.push(
      ...document.querySelector('#status-summary .status-summary-mode')!.textContent!.split(' · '),
    );
    found.push(...document.querySelector('.structure-summary')!.textContent!.split(' · '));
    return found.map((part) => part.trim()).filter((part) => /\d/.test(part));
  });
  return parts.map((part) => {
    const number = part.match(/\d[\d.]*/)![0];
    const word = part
      .replace(/[^\p{L} ]/gu, ' ')
      .trim()
      .split(/\s+/)
      .at(-1)!
      .toLowerCase();
    return { part, key: `${number}:${word.slice(0, 4)}` };
  });
}

test('status summary: the lab (a partial scan) has the coverage in the warning colour, and its summary lists each number once, with its base', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const close = await openOnly(page, lab());
  await page.goto('/');
  const model = await workspace(page);
  const files = model.stats.files;
  const coverage = `${model.stats.parsed} de ${files} arquivos lidos`;

  // The bar: one trigger at the right, in the warning colour.
  const trigger = statusTrigger(page);
  await expect(trigger).toHaveText(coverage);
  await expect(trigger).toHaveAttribute('data-tour', 'status');
  await expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
  expect(await colorOf(trigger)).toBe(await toneColor(page, 'warning'));
  const bar = page.locator('.app-footer');
  for (const gone of ['Pronto', 'Somente leitura', 'projetos', 'relações', 'citados'])
    await expect(bar).not.toContainText(gone);
  await expect(bar.getByRole('button', { name: 'Estado', exact: true })).toHaveCount(0);

  // The summary opens above the trigger, aligned to its right, with the focus.
  await trigger.click();
  const summary = page.getByRole('dialog', { name: 'Resumo da leitura' });
  await expect(summary).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  const [box, button] = [(await summary.boundingBox())!, (await trigger.boundingBox())!];
  expect(box.y + box.height).toBeLessThanOrEqual(button.y);
  expect(Math.abs(box.x + box.width - (button.x + button.width))).toBeLessThanOrEqual(1);
  await expect(summary.locator('.status-summary-when')).toHaveText(
    /^Leitura de hoje, \d{2}:\d{2}$/,
  );
  await expect(summary.locator('.status-summary-mode')).toHaveText(
    '3 projetos abertos · somente leitura',
  );
  await expect(summary.locator('h3')).toHaveText(['Arquivos', 'Referências']);
  const rows = summary.locator('[data-row]');
  await expect(rows).toHaveCount(6);
  expect(
    await rows.evaluateAll((items) => items.map((item) => item.getAttribute('data-row'))),
  ).toEqual(['coverage', 'text', 'unreadable', 'symlinks', 'relations', 'unresolved']);
  const unresolved = model.nodes.filter(
    (node: { kind: string }) => node.kind === 'unresolved',
  ).length;
  await expect(summary.locator('.status-summary-lead')).toHaveText([
    coverage,
    '1 arquivo não lido',
    '1 falha de leitura',
    '2 links simbólicos',
    `${model.stats.edges} relações`,
    `${unresolved} citados não encontrados`,
  ]);
  const bases = [
    'arquivos listados, sem pastas nem links simbólicos',
    'acima do limite de tamanho',
    'falha ao abrir, listar ou decodificar',
    'listados, não seguidos',
    'cada referência, com repetições e convenções',
    'destino escrito sem arquivo',
  ];
  await expect(summary.locator('.status-summary-base')).toHaveText(bases);
  for (const base of bases) expect(base.split(' ').length).toBeLessThanOrEqual(7);
  // Colour only for the warnings: the coverage and the two causes; the rest in the text colour.
  const warning = await toneColor(page, 'warning');
  for (const key of ['coverage', 'text', 'unreadable'])
    expect(await colorOf(statusRow(page, key).locator('.status-summary-lead'))).toBe(warning);
  for (const key of ['symlinks', 'relations', 'unresolved'])
    expect(await colorOf(statusRow(page, key).locator('.status-summary-lead'))).not.toBe(warning);
  // The links are underlined text, at least 24 px tall; no icon and no type under 11 px.
  const links = summary.getByRole('button');
  await expect(links).toHaveCount(3);
  for (const link of await links.all()) {
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(24);
    expect(
      await link
        .locator('.status-summary-lead')
        .evaluate((lead) => getComputedStyle(lead).textDecorationLine),
    ).toBe('underline');
  }
  await expect(summary.locator(ALERT_ICONS)).toHaveCount(0);
  await expect(summary.locator('svg')).toHaveCount(0);
  expect(Math.min(...(await textSizes(summary)))).toBeGreaterThanOrEqual(11);
  expect(Math.min(...(await textSizes(page.locator('.app-footer'))))).toBeGreaterThanOrEqual(11);

  // The keyboard: Tab goes through the links, Esc closes and gives the focus back to the trigger.
  await page.keyboard.press('Tab');
  await expect(statusRow(page, 'text').getByRole('button')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(statusRow(page, 'unreadable').getByRole('button')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(statusRow(page, 'unresolved').getByRole('button')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(summary).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  // A click outside closes it, as it does the menus.
  await trigger.click();
  await expect(summary).toBeVisible();
  const header = (await page.locator('.app-header').boundingBox())!;
  await page.mouse.click(header.x + header.width / 2, header.y + header.height / 2);
  await expect(summary).toHaveCount(0);

  // Each link opens the Audit on its cause.
  await openStatus(page);
  await statusRow(page, 'text').getByRole('button').click();
  await expect(summary).toHaveCount(0);
  await expect(auditTab(page, 'Avisos')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Tipo de observação')).toHaveValue('limit');
  await openStatus(page);
  await statusRow(page, 'unreadable').getByRole('button').click();
  await expect(auditTab(page, 'Avisos')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Tipo de observação')).toHaveValue('unreadable');
  await openStatus(page);
  await statusRow(page, 'unresolved').getByRole('button').click();
  await expect(auditTab(page, 'Todas')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Tipo de observação')).toHaveValue('unresolved-targets');
  await close();
  expect(errors).toEqual([]);
});

test('status summary: no quantity is shown twice among the bar, the summary and the Structure header (the lab)', async ({
  page,
}) => {
  const roots = lab();
  const close = await openOnly(page, roots);
  await page.goto('/');
  await enterProject(page, 'aurora');
  // The root of aurora, then a folder with files that were not read.
  for (const folder of [null, 'limites']) {
    if (folder) await page.locator('.structure-open', { hasText: folder }).first().click();
    await openStatus(page);
    const found = await quantities(page);
    const keys = found.map((item) => item.key);
    // The coverage is the trigger, and the summary repeats it only as the row with its base.
    const coverage = keys[found.findIndex((item) => item.part.endsWith('arquivos lidos'))];
    expect(
      keys.filter((key) => key === coverage),
      found.map((item) => item.part).join(' | '),
    ).toHaveLength(2);
    // The links of the folder shown, in the Structure, and those of the scan, in the summary: two bases
    // that give the same number in the root of aurora, where all of the lab's links are.
    const symlinks = folder ? '' : '2:simb';
    if (symlinks)
      expect(
        keys.filter((key) => key === symlinks),
        found.map((item) => item.part).join(' | '),
      ).toHaveLength(2);
    const others = keys.filter((key) => key !== coverage && key !== symlinks);
    expect(new Set(others).size, found.map((item) => item.part).join(' | ')).toBe(others.length);
    await page.keyboard.press('Escape');
  }
  // The Structure counts the folder shown; "not read" only where a limit or a failure kept files out.
  const header = page.locator('.structure-summary').first();
  await expect(header).toHaveText('0 pastas · 2 arquivos · 2 não lidos');
  const unread = header.locator('.structure-unread');
  expect(await colorOf(unread)).toBe(await toneColor(page, 'warning'));
  await expect(unread).toHaveAttribute(
    'title',
    'grande.md: acima do limite de tamanho\ninvalido-utf8.md: falha ao abrir, listar ou decodificar',
  );
  await page.locator('.structure-up').click();
  await expect(header).not.toContainText('lido');
  await close();
});

test('status summary: the counts of the explorer and of the tools have the bases of the summary and one format', async ({
  page,
}) => {
  const close = await openOnly(page, lab());
  await page.goto('/');
  const model = await workspace(page);
  await enterProject(page, 'aurora');
  const explorer = page.locator('.explorer');
  // "Todos" counts the files of the coverage (no symbolic link); the tab counts with "·" too.
  await expect(explorer.getByLabel('Classe dos arquivos').locator('option').first()).toHaveText(
    `Todos · ${model.stats.files}`,
  );
  await expect(statusTrigger(page)).toHaveText(
    new RegExp(` de ${model.stats.files} arquivos lidos$`),
  );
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
  // Changes uses the same format ("?" while part of it was not compared), the number muted.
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
            conventions: false,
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

test('status summary: a symbolic link is listed, but no count of files takes it, and the class filter leaves it out', async ({
  page,
}) => {
  const root = linked();
  const close = await openOnly(page, [root]);
  await page.goto('/');
  await enterProject(page, 'vinculos');
  const explorer = page.locator('.explorer');
  await expect(statusTrigger(page)).toHaveText('2 de 2 arquivos lidos');
  const classes = explorer.getByLabel('Classe dos arquivos');
  await expect(classes.locator('option')).toHaveText([
    'Todos · 2',
    'Instruções · 1',
    'Memória · 0',
    'Skills · 0',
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
  // No link in the root: the header does not name any.
  await expect(header).toHaveText('1 pasta · 1 arquivo');
  await classes.selectOption('other');
  await expect.poll(listed).toEqual([join(root, 'docs', 'b.md')]);
  await expect(header).toHaveText('Filtro de classe: 1 arquivo nesta pasta e nas subpastas (de 2)');
  await classes.selectOption('');
  await expect.poll(listed).toHaveLength(3);
  // The folder with the link: one file, and the link apart, as the summary names it.
  await page.locator('.structure-open', { hasText: /^docs$/ }).click();
  await expect(header).toHaveText('0 pastas · 1 arquivo · 1 link simbólico');
  await openStatus(page);
  await expect(statusRow(page, 'symlinks').locator('.status-summary-lead')).toHaveText(
    '1 link simbólico',
  );
  await page.keyboard.press('Escape');
  // The card of the folder in the map of the root counts the same file.
  await page.locator('.structure-up').click();
  await showMap(page);
  const card = page.locator('.react-flow__node-file', {
    has: page.locator(`strong[title="${join(root, 'docs')}"]`),
  });
  await expect(card.locator('.item-facts')).toHaveText('1 arquivo');
  await close();
});

test('status summary: the focus leaving it closes it, also past the last link, and Esc gives the focus back to the trigger', async ({
  page,
}) => {
  const close = await openOnly(page, [whole()]);
  await page.goto('/');
  const trigger = statusTrigger(page);
  const summary = page.getByRole('dialog', { name: 'Resumo da leitura' });
  const link = statusRow(page, 'unresolved').getByRole('button');
  // Back to the trigger, which belongs to it, it stays open.
  await trigger.click();
  await expect(summary).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(trigger).toBeFocused();
  await expect(summary).toBeVisible();
  // Tab past its last link: nothing follows it on the page, and the focus leaves for the browser.
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(summary).toHaveCount(0);
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  // The focus taken away by other means, to the page itself, closes it too.
  await trigger.click();
  await expect(summary).toBeFocused();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await expect(summary).toHaveCount(0);
  // Esc from a link: closed, with the focus on the trigger.
  await trigger.click();
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(summary).toHaveCount(0);
  await expect(trigger).toBeFocused();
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
  // The header says it once: a text button in the warning colour, with the numbers of the scan summary.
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
  // And the marker of a project with only a warning opens Warnings.
  await marker(capped).click();
  await expect(page.getByLabel('Projeto da auditoria')).toHaveValue(capped);
  await expect(auditTab(page, 'Avisos')).toHaveAttribute('aria-selected', 'true');
  // The rest of the Audit as it is: the project filter keeps the cap in each project.
  await page.getByLabel('Projeto da auditoria').selectOption(other);
  await expect(auditTab(page, 'Avisos')).toHaveText(/^Avisos\s*1$/);
  // In English, the same header and tooltip.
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

test('status summary: during a scan the trigger says so; with editing on, the summary says the mode', async ({
  page,
}) => {
  const root = whole();
  const close = await openOnly(page, [root]);
  await page.goto('/');
  const trigger = statusTrigger(page);
  await expect(trigger).toHaveText('2 de 2 arquivos lidos');
  expect(await colorOf(trigger)).not.toBe(await toneColor(page, 'warning'));
  await page.route('**/api/refresh', async (route) => {
    await new Promise((done) => setTimeout(done, 800));
    await route.continue();
  });
  await page.getByRole('button', { name: 'Reler diretórios', exact: true }).click();
  await expect(trigger).toHaveText('Lendo arquivos…');
  await expect(trigger).toHaveText('2 de 2 arquivos lidos');
  await page.unrouteAll();
  const headers = await sessionHeaders(page);
  await page.request.post('/api/edit/enable', { headers, data: { root } });
  await page.reload();
  await expect(page.locator('.status-bar [data-key="editing"]')).toHaveText(
    'Edição ligada: inteiro',
  );
  await openStatus(page);
  await expect(page.locator('.status-summary-mode')).toHaveText(
    '1 projeto aberto · edição ligada em inteiro',
  );
  await page.keyboard.press('Escape');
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
 * the trigger stays, the line and column leave before "Editing on", only the project's name is cut (with an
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
  expect(
    shown.map((part) => part.key),
    label,
  ).toContain('status-summary-button');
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

test('bottom bar: with a long project name, editing on, the cursor and the Conventions box, the right side never reaches the tools, from 600 to 1512 px and in both languages', async ({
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
    await expect(page.locator('.app-footer .convention-toggle')).toHaveCount(map ? 1 : 0);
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
        // The Map shows the Conventions box among the tools; the Structure, without it.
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
        // name shrinks, then the line and column leave, then "Editing on"; the trigger stays.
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
    // The sizes alone give every case but "Editing on" out: whole, the name cut, the cursor out.
    expect([...seen].sort()).toEqual(['cursor', 'cursor, name cut', 'name cut', 'whole']);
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
 * The class line above the tree, at the explorer's default width (246 px, at most 28% of the window; 32%
 * below 1024 px), with the usual numbers: 2,927 files, 10 of them with a missing target, so a four-digit
 * total and class ("Other") and a two-digit count. In each state the selector and "With observations"
 * share one line, whole and inside the explorer, and the tree does not move; longer numbers may wrap.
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
    test(`status summary at ${size.width}×${size.height}: whole, inside the window, readable in both themes`, async ({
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
        const trigger = statusTrigger(page);
        await expect(trigger).toHaveText(size.width < 1024 ? '2 of 2 read' : '2 of 2 files read');
        if (size.width < 1024) await expect(trigger).toHaveAttribute('title', '2 of 2 files read');
        for (const gone of ['Ready', 'Read-only', 'project'])
          await expect(page.locator('.app-footer')).not.toContainText(gone);
        const summary = await openStatus(page);
        await expect(summary).toHaveAttribute('aria-label', 'Scan summary');
        await expect(summary.locator('.status-summary-mode')).toHaveText(
          '1 project open · read-only',
        );
        await expect(summary.locator('.status-summary-lead')).toHaveText([
          '2 of 2 files read',
          '2 relations',
          '1 target not found',
        ]);
        await expect(summary.locator('.status-summary-base')).toHaveText([
          'listed files, without folders or symlinks',
          'every reference, with repeats and conventions',
          'written target with no file',
        ]);
        // Inside the window, with no horizontal scroll and no scroll of its own at this size.
        const box = (await summary.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(size.width);
        expect(box.width).toBeCloseTo(Math.min(340, size.width - 32), 0);
        // Above the trigger, aligned to its right edge.
        const button = (await trigger.boundingBox())!;
        expect(box.y + box.height).toBeLessThanOrEqual(button.y);
        expect(Math.abs(box.x + box.width - (button.x + button.width))).toBeLessThanOrEqual(1);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
        ).toBeLessThanOrEqual(0);
        expect(
          await summary.evaluate((element) => element.scrollHeight - element.clientHeight),
        ).toBe(0);
        for (const selector of [
          '.status-summary-when',
          '.status-summary-mode',
          'h3',
          '.status-summary-lead',
          '.status-summary-base',
        ])
          expect(
            await readable(summary.locator(selector).first()),
            `${selector} (${theme})`,
          ).toBeGreaterThanOrEqual(4.5);
        expect(
          await readable(trigger.locator('span')),
          `trigger (${theme})`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(Math.min(...(await textSizes(summary)))).toBeGreaterThanOrEqual(11);
        await page.screenshot({
          path: test.info().outputPath(`status-summary-${size.width}-${theme}.png`),
        });
        await page.keyboard.press('Escape');
        await expect(trigger).toBeFocused();
      }
      await close();
    });
  });
