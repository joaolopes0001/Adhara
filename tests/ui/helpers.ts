import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runMoreAction } from './more-menu';

/**
 * The environment of a server a spec starts by itself. HOME is the run's (playwright.config.ts), or `home`:
 * the folders of a harness that the server reads outside the projects are synthetic, never the caller's.
 * The machine's protection lists, which the server would not find under that HOME, are added to the list
 * of its state, as the suite's server has them.
 */
export function ownServerEnv(state: string, home = join(process.env.AAE_UI_RUN_DIR!, 'home')) {
  const lists = join(process.env.AAE_UI_RUN_DIR!, 'state', 'protected-paths.txt');
  if (existsSync(lists)) appendFileSync(join(state, 'protected-paths.txt'), readFileSync(lists));
  return { ...process.env, HOME: home };
}

/**
 * The first-run tour marked as seen. The tour opens by itself on the first view of a project in a profile
 * without this key and takes the focus: playwright.config.ts stores it for every page of the suite, and a
 * spec that starts from another storage stores it too (`newProfile`, or its own `addInitScript`).
 */
export const TOUR_SEEN = { name: 'aae-tour', value: 'seen' };

/**
 * A new profile, in English: nothing stored but `TOUR_SEEN`. `test.use({ storageState: newProfile })`;
 * the origin is the suite's server.
 */
export const newProfile = async (
  { baseURL }: { baseURL: string | undefined },
  use: (state: {
    cookies: [];
    origins: { origin: string; localStorage: { name: string; value: string }[] }[];
  }) => Promise<void>,
) => await use({ cookies: [], origins: [{ origin: baseURL!, localStorage: [TOUR_SEEN] }] });

/** WCAG contrast ratio between two computed `rgb()`/`rgba()` colors. */
export function contrast(a: string, b: string) {
  const luminance = (color: string) =>
    color
      .match(/[\d.]+/g)!
      .slice(0, 3)
      .map(Number)
      .map((value) => value / 255)
      .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
      .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/**
 * The lucide icons that say a tone or a state by their drawing (problem, warning, error, refusal,
 * information, done, working), by the class lucide gives each, whatever name it was imported under
 * (`AlertCircle` draws `lucide-circle-alert`). Scope it to an alert surface: the "i" is also the icon of a
 * few controls (the Status menu button). tests/test_alert_icons.py checks the
 * imports of every module of `src/`.
 */
export const ALERT_ICONS = [
  'triangle-alert',
  'circle-alert',
  'octagon-alert',
  'shield-alert',
  'info',
  'badge-alert',
  'badge-info',
  'message-square-warning',
  'message-circle-warning',
  'file-exclamation-point',
  'circle-x',
  'ban',
  'octagon-x',
  'shield-x',
  'circle-check',
  'circle-check-big',
  'loader',
  'loader-circle',
  'loader-pinwheel',
]
  .map((name) => `svg.lucide-${name}`)
  .join(', ');

/** The colour of a tone (`problem`, `warning`, `info`) in the current theme, as the page resolves it. */
export async function toneColor(page: Page, tone: 'problem' | 'warning' | 'info') {
  return await page.evaluate((name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(--tone-${name})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, tone);
}

/** The computed text colour of an element. */
export const colorOf = (locator: Locator) =>
  locator.evaluate((element) => getComputedStyle(element).color);

/**
 * The colours of every line of the Audit list, strictly: what is written on a problem or warning line in that
 * tone; on an informative line the destination in the normal text colour, a fact without destination and
 * any note ("não conclusivo") in the muted colour: the tone of the line gives the colour, nothing else.
 * Returns how many lines it checked.
 */
export async function expectAuditLineColours(page: Page, label = '') {
  const tones = {
    problem: await toneColor(page, 'problem'),
    warning: await toneColor(page, 'warning'),
    info: await toneColor(page, 'info'),
  };
  const normal = await colorOf(page.locator('.audit-observations'));
  const lines = await page.locator('.audit-observations .audit-line:not(.signal)').all();
  for (const line of lines) {
    const tone = ((await line.getAttribute('class'))!.match(/tone-(problem|warning|info)/) ??
      [])[1] as keyof typeof tones | undefined;
    expect(tone, `${label} tone class`).toBeDefined();
    for (const target of await line.locator('.file-observation-target').all())
      expect(await colorOf(target), `${label} target (${tone})`).toBe(
        tone === 'info' ? normal : tones[tone!],
      );
    for (const text of await line.locator('.file-observation-text').all())
      expect(await colorOf(text), `${label} fact (${tone})`).toBe(tones[tone!]);
    for (const note of await line.locator('.file-observation-type').all())
      expect(await colorOf(note), `${label} type or note (${tone})`).toBe(tones.info);
  }
  return lines.length;
}

/** Contrast of an element's text against the first opaque background among it and its ancestors. */
export async function readable(locator: Locator) {
  const colors = await locator.evaluate((element) => {
    let node: Element | null = element,
      background = 'rgba(0, 0, 0, 0)';
    while (node && /rgba\(.*, 0\)$|transparent/.test(background)) {
      background = getComputedStyle(node).backgroundColor;
      node = node.parentElement;
    }
    return { color: getComputedStyle(element).color, background };
  });
  return contrast(colors.color, colors.background);
}

/**
 * Checks the contrast of the first element of each selector in the dark theme and then in the light one,
 * saving a capture of the tool panel in each; it leaves the light theme on.
 */
export async function inBothThemes(page: Page, selectors: string[], name: string) {
  for (const [theme, next] of [
    ['dark', 'claro'],
    ['light', 'escuro'],
  ]) {
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    for (const selector of selectors)
      expect(
        await readable(page.locator(selector).first()),
        `${selector} (${theme})`,
      ).toBeGreaterThanOrEqual(4.5);
    await page
      .locator('.tool-panel')
      .screenshot({ path: test.info().outputPath(`${name}-${theme}.png`) });
    await runMoreAction(page, `Ativar tema ${next}`);
  }
}

/** Headers of an API call: the session token of the server under test. */
export async function sessionHeaders(page: Page) {
  const { token } = await (await page.request.get('/api/session')).json();
  return { 'X-AAE-Token': token };
}

/** Closes every open project, so that a test sees only the ones it opens. */
export async function closeAllProjects(page: Page, headers: Record<string, string>) {
  for (const old of (await (await page.request.get('/api/workspace', { headers })).json()).roots)
    await page.request.post('/api/close', { headers, data: { path: old.path } });
}

/** Closes every open project and opens `roots`; returns the function that closes them again. */
export async function openOnly(page: Page, roots: string[]) {
  const headers = await sessionHeaders(page);
  await closeAllProjects(page, headers);
  for (const path of roots)
    expect((await page.request.post('/api/open', { headers, data: { path } })).status()).toBe(200);
  return async () => {
    for (const path of roots) await page.request.post('/api/close', { headers, data: { path } });
  };
}

/** Closes every open project and opens `root`; returns the function that reads the workspace model. */
export async function openOnlyWithWorkspace(page: Page, root: string) {
  const headers = await sessionHeaders(page);
  const workspace = async () =>
    await (await page.request.get('/api/workspace', { headers })).json();
  for (const old of (await workspace()).roots)
    await page.request.post('/api/close', { headers, data: { path: old.path } });
  expect((await page.request.post('/api/open', { headers, data: { path: root } })).status()).toBe(
    200,
  );
  return workspace;
}

/**
 * Selects a file by the search (Ctrl+K) and checks that the inspector shows it, then clears the search.
 * The first click selects it (in a map, it only moves the map); a second one on the selection opens the
 * inspector.
 */
export async function selectFile(page: Page, path: string) {
  await page.keyboard.press('Control+k');
  await page.getByLabel('Buscar arquivos').fill(path.split('/').slice(-2).join('/'));
  const result = page
    .locator('.search-results button', { hasText: path.split('/').at(-1)! })
    .first();
  await result.click();
  await expect(page.locator('.breadcrumbs [aria-current="location"]')).toHaveText(
    path.split('/').at(-1)!,
  );
  await result.click();
  await expect(page.locator('.inspector .inspector-head h2')).toHaveAttribute('title', path);
  await page.getByLabel('Limpar busca').click();
}

/**
 * Leaves Home (the list of projects, where the explorer and the inspector do not appear) for the Structure
 * of the root of an open project, as a click on its row does: the first one listed, or the one named.
 */
export async function enterProject(page: Page, name?: string) {
  const rows = page.locator('.home-row.is-folder');
  const escaped = name?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const row = escaped
    ? rows.filter({
        has: page.locator('.structure-open > span', { hasText: new RegExp(`^${escaped}$`) }),
      })
    : rows.first();
  await row.locator('.structure-open').click();
  await expect(page.locator('.home-list')).toHaveCount(0);
}

/**
 * The Map of the only view, by its Estrutura | Mapa switch in the top bar: the map of the folder the
 * Estrutura shows, with the selected file's card marked when a file is selected.
 */
export async function showMap(page: Page) {
  const button = page.locator('#top-view-mode').getByRole('button', { name: /^Mapa de / });
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
}

/** On the map of the folder of the selected file, the click on its marked card that shows its map. */
export async function clickMarked(page: Page) {
  const file = page.locator('.folder-map .file-tile.item-tile.focused').first();
  await expect(file).toBeVisible();
  await file.click();
}

/**
 * The map of the selected file: the switch shows its folder, and a click on its marked card its map; a file
 * without a card there gets its own map from the switch.
 */
export async function showFileMap(page: Page) {
  await showMap(page);
  await expect(page.locator('.map-workspace .react-flow__node').first()).toBeVisible();
  if (await page.locator('.folder-map .file-tile.item-tile.focused').count())
    await clickMarked(page);
  await expect(page.locator('.folder-map')).toHaveCount(0);
}

/**
 * The observations of the selected file, in the box that their count opens over the text. Opens it when it
 * is closed (a menu of the top bar or a click elsewhere closes it) and returns it.
 */
export async function openObservations(page: Page) {
  const count = page.locator('.inspector .observations-open');
  if ((await count.getAttribute('aria-expanded')) !== 'true') await count.click();
  const list = page.locator('.inspector .observations-popover');
  await expect(list).toBeVisible();
  return list;
}

/**
 * What the "…" of the inspector says of the selected file, after its actions: the facts its name line
 * leaves out (the class and lines that do not fit, the read note, the conventions, the declared name).
 */
export async function fileFacts(page: Page) {
  await page.locator('.inspector .inspector-more').click();
  const menu = page.locator('#inspector-file-menu');
  await expect(menu).toBeVisible();
  const facts = (await menu.locator('.menu-info').allInnerTexts()).map((text) => text.trim());
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  return facts;
}

/** "Definir como A" or "B", from the "…" on the name line of the inspector. */
export async function setAs(page: Page, which: 'A' | 'B') {
  await page.locator('.inspector .inspector-more').click();
  await page.getByRole('menuitem', { name: `Definir como ${which}`, exact: true }).click();
}
/** Writes each file (path relative to `root`, then text), creating the folders on the way. */
export function writeTree(root: string, files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), text);
  }
}

/** The Summary's button, in the top bar. */
export const summaryTool = (page: Page) => page.locator('[data-tour="status"]');
/** "Partial scan", at the end of the bottom bar, when a limit or a failure cut the scan. */
export const partialStatus = (page: Page) => page.locator('.status-bar .status-partial');
/** The Summary's tabs and lists, in the box under its button. */
export const summaryContent = (page: Page) => page.locator('.summary-content');
/** Opens the Summary (if it is not open yet) on a tab and returns its content. */
export async function openSummary(page: Page, tab: 'scan' | 'references' = 'scan') {
  const content = summaryContent(page);
  if (!(await content.isVisible())) await summaryTool(page).click();
  await expect(content).toBeVisible();
  await content.locator(`[role="tab"][data-tab="${tab}"]`).click();
  await expect(content.locator(`[role="tabpanel"][data-tab="${tab}"]`)).toBeVisible();
  return content;
}
/** Closes the Summary by its button, as a second click on a tool closes its panel. */
export async function closeSummary(page: Page) {
  if (await summaryContent(page).isVisible()) await summaryTool(page).click();
  await expect(summaryContent(page)).toHaveCount(0);
}
/**
 * A row of the Summary, by its key: on Scan, `read`, `other`, `limit`, `unreadable`, `depth`, `unlisted`,
 * `inventory`, `symlinks`; on References, `written`, `unresolved`, `relations-cut`, `items`, `leave`,
 * `arrive`...; a block's heading (its total) is `summaryTotal`.
 */
export const summaryRow = (page: Page, key: string) =>
  page.locator(`.summary-content [data-row="${key}"]`);
/** The number of a block's heading: `files` (the files listed), `files`... */
export const summaryTotal = (page: Page, block: string) =>
  page.locator(`.summary-content [data-block="${block}"] .summary-heading [data-number]`);
/** Opens the Summary on a tab and clicks the link of one of its rows. */
export async function clickSummary(page: Page, tab: 'scan' | 'references', key: string) {
  await openSummary(page, tab);
  await summaryRow(page, key).getByRole('button').first().click();
}
/** Checks the number of a row of the Summary, then closes it. */
export async function expectSummaryRow(
  page: Page,
  tab: 'scan' | 'references',
  key: string,
  number: string | RegExp,
) {
  await openSummary(page, tab);
  await expect(summaryRow(page, key).locator('.summary-number')).toHaveText(number);
  await closeSummary(page);
}
/**
 * The block of the folder of the view on the Summary's References tab, as its map sums it: the title, the
 * items (and their kinds) and each number as the screen writes it; the Summary is left closed.
 */
export async function folderSummary(page: Page) {
  await openSummary(page, 'references');
  const block = page.locator('.summary-content [data-block="folder-references"]');
  await expect(block).toBeVisible();
  const text = async (locator: Locator) => (await locator.textContent())!.trim();
  const number = (key: string) => text(block.locator(`[data-row="${key}"] > .summary-number`));
  const facts = {
    title: await text(block.locator('.summary-heading > span').first()),
    items: await number('items'),
    kinds: await text(block.locator('[data-row="items"] > .summary-detail')),
    written: await number('written-here'),
    between: await number('between'),
    inside: await number('inside'),
    leave: await number('leave'),
    arrive: await number('arrive'),
  };
  await closeSummary(page);
  return facts;
}
/** The files listed and read, from the Summary's Scan tab, which is left closed. */
export async function scanCounts(page: Page) {
  await openSummary(page, 'scan');
  // A row with zero is left out of the Summary.
  const number = async (locator: Locator) =>
    (await locator.count()) ? Number((await locator.textContent())!.replace(/\D/g, '')) : 0;
  const counts = {
    listed: await number(summaryTotal(page, 'files')),
    read: await number(summaryRow(page, 'read').locator('.summary-number')),
    other: await number(summaryRow(page, 'other').locator('.summary-number')),
    limit: await number(summaryRow(page, 'limit').locator('.summary-number')),
  };
  await closeSummary(page);
  return counts;
}
/** Waits for the scan in progress, if any: the bottom bar no longer says "Lendo arquivos…". */
export async function scanDone(page: Page) {
  await expect(page.locator('.status-bar')).not.toContainText('Lendo arquivos…');
}
/** Checks that the Summary counts `count` open projects: its selector offers each one after "Todos os projetos", then closes it. */
export async function expectSummaryProjects(page: Page, count: number) {
  await openSummary(page, 'scan');
  const select = page.getByRole('combobox', { name: 'Projeto do resumo' });
  if (count > 1) await expect(select.locator('option')).toHaveCount(count + 1);
  else await expect(select).toHaveCount(0);
  await closeSummary(page);
}
