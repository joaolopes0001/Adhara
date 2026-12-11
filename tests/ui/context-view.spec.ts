// The Context view against a server of its own whose HOME is synthetic: the user's folders of Claude Code
// and Codex, the memory of the project and a folder above it, and a project with the files of each harness.
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  closeSummary,
  enterProject,
  fileFacts,
  openSummary,
  ownServerEnv,
  readable,
  summaryTotal,
  writeTree,
} from './helpers';

/** `count` lines of 64 bytes with their newline, the last one without it. */
const fixed = (title: string, count: number) =>
  Array.from({ length: count }, (_, i) => `- ${title} ${i + 1} `.padEnd(63, 'x')).join('\n');

let base = '';
let home = '';
let project = '';
let memory = '';
let server: { child: ChildProcess; url: string };

test.beforeAll(async () => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'aae-context-')));
  home = join(base, 'home');
  project = join(home, 'w', 'loja');
  memory = join(home, '.claude', 'projects', project.replace(/[^A-Za-z0-9]/g, '-'), 'memory');
  writeTree(home, {
    '.claude/CLAUDE.md': '# User\n\nAnswer briefly.\n',
    '.claude/rules/style.md': '# Style\n\nShort sentences.\n',
    '.claude/settings.json': JSON.stringify(
      {
        outputStyle: 'concise',
        hooks: {
          PostToolUse: [
            { matcher: 'Edit', hooks: [{ type: 'command', command: 'prettier --write' }] },
          ],
        },
        env: { API_TOKEN: 'not-for-the-screen' },
      },
      null,
      2,
    ),
    '.codex/AGENTS.md': '# Codex user\n\nSmall diffs.\n',
    // Root markers other than .git: where Codex's chain starts is not known, apart from any file.
    '.codex/config.toml':
      'project_root_markers = [".git", ".hg"]\n\n[mcp_servers.db]\ncommand = "db-server"\nenv = { DB_TOKEN = "not-for-the-screen" }\n',
    '.cursor/mcp.json': JSON.stringify(
      {
        mcpServers: {
          docs: {
            url: 'https://docs.example/mcp',
            headers: { Authorization: 'Bearer not-for-the-screen' },
          },
        },
      },
      null,
      2,
    ),
    'w/CLAUDE.md': '# Above\n\nShared by the projects of w.\n',
  });
  // 250 lines with no newline at the end: Claude Code reads 200 of them.
  writeTree(memory, {
    'MEMORY.md': [
      '# Memory',
      '- [Debug](debug.md)',
      ...Array.from({ length: 248 }, (_, i) => `- note ${i + 1}`),
    ].join('\n'),
    'debug.md': '# Debug\n\nUse the logs.\n',
    'old.md': '# Old\n\nNot cited.\n',
  });
  writeTree(project, {
    'CLAUDE.md': '# Shop\n\nSee @docs/conventions.md\n\nShared: [above](../CLAUDE.md)\n',
    'docs/conventions.md': '# Conventions\n\nTabs.\n',
    'AGENTS.md': '# Agents\n\nFor any harness.\n',
    // 38,399 bytes: Codex's ceiling of 32 KiB ends at the newline of line 512.
    'AGENTS.override.md': fixed('Override', 600),
    'GEMINI.md': '# Gemini\n\nFor Antigravity.\n',
    '.cursor/rules/always.mdc': '---\nalwaysApply: true\n---\n# Always\n',
    '.claude/settings.json': JSON.stringify(
      {
        hooks: {
          PreToolUse: [
            { matcher: 'Bash', hooks: [{ type: 'command', command: 'scripts/guard.sh --strict' }] },
          ],
          SessionStart: [
            {
              matcher: 'startup',
              hooks: [{ type: 'command', command: 'scripts/context.sh --brief' }],
            },
          ],
        },
      },
      null,
      2,
    ),
    '.claude/rules/tests.md': '# Tests\n\nRun them.\n',
    '.claude/rules/api.md': '---\npaths:\n  - packages/api/**\n---\n# API rule\n',
    'packages/api/CLAUDE.md': '# API\n\nFolder rules.\n',
    'packages/api/AGENTS.md': '# API agents\n\nFolder rules.\n',
  });
  const state = join(base, 'state');
  mkdirSync(state);
  server = await startServer(state);
  const { token } = await (await fetch(`${server.url}/api/session`)).json();
  const opened = await fetch(`${server.url}/api/open`, {
    method: 'POST',
    headers: { 'X-AAE-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: project }),
  });
  expect(opened.status).toBe(200);
});

test.afterAll(async () => {
  if (server) await stopServer(server.child);
});

test.beforeEach(async ({ page }) => {
  // The suite's storageState only reaches its own server: the tour seen, the language and the theme of
  // each test (`theme` and `lang` in the URL of `open`).
  await page.addInitScript(() => {
    const query = new URLSearchParams(location.search);
    localStorage.setItem('aae-tour', 'seen');
    localStorage.setItem('aae-lang', query.get('lang') ?? 'en');
    localStorage.setItem('aae-theme', query.get('theme') ?? 'dark');
  });
});

/** The app on this test's server, in the Context view of the project's root. */
async function open(page: Page, { lang = 'en', theme = 'dark' } = {}) {
  await page.goto(`${server.url}/?lang=${lang}&theme=${theme}`);
  await enterProject(page, 'loja');
  const button = page.locator('#top-view-mode button').nth(2);
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.context-list[aria-busy="false"]')).toBeVisible();
}

/** A capture of the window once its transitions (a section opening, the inspector sliding in) end. */
async function capture(page: Page, name: string) {
  await settled(page);
  await page.screenshot({ path: test.info().outputPath(name) });
}
const settled = (page: Page) =>
  page.evaluate(() => Promise.all(document.getAnimations().map((item) => item.finished)));

const section = (page: Page, name: string) =>
  page.locator(`.context-section[data-section="${name}"]`);
/**
 * The rows of a section as “number|path|third column”, opening it first. The third column is the cut of a
 * file at the start, the kind and trigger, what a configuration file declares (its lines apart by “ / ”), or
 * the reason of a row that does not enter, said once for its group.
 */
async function rows(page: Page, name: string) {
  const title = section(page, name).locator('button.context-title');
  if ((await title.count()) && (await title.getAttribute('aria-expanded')) === 'false')
    await title.click();
  return section(page, name)
    .locator('.context-row')
    .evaluateAll((items) => {
      // The text as it reads: a dot between the parts, a space before a count or a state.
      const said = (node: Node): string => {
        if (!(node instanceof Element)) return node.textContent ?? '';
        if (node.matches('.is-narrow, .is-ceiling')) return '';
        if (node.matches('.context-dot')) return ' · ';
        const text = [...node.childNodes].map(said).join('');
        if (node.matches('.context-count, .context-state-word')) return ` ${text}`;
        if (node.matches('.context-event, .context-label')) return `${text} `;
        if (node.matches('.context-server + .context-server')) return `, ${text}`;
        return text;
      };
      const part = (item: Element, selector: string) => {
        const found = item.querySelector(selector);
        return found ? said(found) : '';
      };
      return items.map((item) => {
        const group = item.closest('.context-group');
        const third = group
          ? said(group.querySelector('.context-reason')!)
          : item.querySelector('.context-facts')
            ? [...item.querySelectorAll('.context-fact')].map(said).filter(Boolean).join(' / ')
            : part(item, '.context-third');
        return [part(item, '.context-number'), part(item, '.context-path'), third].join('|');
      });
    });
}
const harness = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const row = (page: Page, name: string, path: string) =>
  section(page, name).locator('.context-row', { hasText: path }).first();
/** The element of a row that takes the focus and its tooltip: the row, or the path of a configuration file. */
const rowOf = (page: Page, path: RegExp) =>
  page.locator('.context-list [data-tip]', {
    has: page.locator('.context-path', { hasText: path }),
  });
const linked = (page: Page) => page.getByRole('region', { name: 'Linked to loja' });
const inspectorPath = (page: Page) => page.locator('.inspector .inspector-head h2');

test('Claude Code at the root: the start in order with the cut of MEMORY.md and the mark of the hook, then what enters later, the configuration with its hooks, and what does not enter, each with its reason', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 671 });
  await open(page);
  await expect(harness(page, 'Claude Code')).toHaveAttribute('aria-selected', 'true');
  expect(await rows(page, 'start')).toEqual([
    '1|~/.claude/CLAUDE.md|',
    '2|~/.claude/rules/style.md|',
    '3|~/w/CLAUDE.md|',
    '4|CLAUDE.md|',
    '|docs/conventions.md|',
    '5|.claude/rules/tests.md|',
    '6|~/.claude/projects/…/memory/MEMORY.md|200 of 250 lines enter',
    '|SessionStart scripts/context.sh --brief|',
  ]);
  // The imported file has no number and sits in, under the file that imports it.
  const indents = await section(page, 'start')
    .locator('.context-path')
    .evaluateAll((items) => items.map((item) => parseFloat(getComputedStyle(item).paddingLeft)));
  expect(indents[4]).toBeGreaterThan(indents[3]);
  // The output of a SessionStart hook is no file: it has no size, so the total, under the title, is a floor.
  await expect(section(page, 'start').locator('.context-total')).toHaveText(/^at least \d/);
  const hookRow = row(page, 'start', 'scripts/context.sh');
  await expect(hookRow.locator('.context-size')).toHaveText('');
  await expect(hookRow.locator('.context-seg')).toHaveCount(0);
  // The folder of the session is the trail of the top bar, not repeated here; nothing apart from the rows
  // is uncertain, so the tab is plain.
  await expect(page.locator('.context-bar')).toHaveText(
    'Claude CodeCodexCursorAntigravityAGENTS.md convention',
  );
  await expect(harness(page, 'Claude Code')).not.toHaveClass(/is-conditional/);
  await expect(harness(page, 'Claude Code')).not.toHaveAttribute('data-tip');
  // The imported file takes its place on the ruler right after the file that imports it, and the
  // next file starts where it ends. The mark of the hook, open, starts where the last file stops entering.
  // Read in one go, from one rendering of the ruler.
  const [importer, imported, next, memoryBar, hookMark] = await section(page, 'start')
    .locator('.context-row')
    .evaluateAll((items) =>
      [
        ['CLAUDE.md', '.context-seg'],
        ['docs/conventions.md', '.context-seg'],
        ['.claude/rules/tests.md', '.context-seg'],
        ['~/.claude/projects/…/memory/MEMORY.md', '.context-seg'],
        ['SessionStartscripts/context.sh --brief', '.context-hook'],
      ].map(([path, mark]) => {
        // The path as shown, without the cut that a narrow window writes beside the name.
        const shown = (row: Element) =>
          [...(row.querySelector('.context-path')?.children ?? [])]
            .filter((part) => !part.classList.contains('is-narrow'))
            .map((part) => part.textContent)
            .join('');
        const item = items.find((row) => shown(row) === path);
        const box = item!.querySelector(mark)!.getBoundingClientRect();
        return { x: box.x, width: box.width };
      }),
    );
  expect(imported.width).toBeGreaterThan(1);
  expect(Math.abs(imported.x - (importer.x + importer.width))).toBeLessThan(1);
  expect(Math.abs(next.x - (imported.x + imported.width))).toBeLessThan(1);
  expect(Math.abs(hookMark.x - (memoryBar.x + memoryBar.width))).toBeLessThan(1);
  // The cut is a loss the harness does not warn about: in the warning tone, and hollow on the ruler.
  const memoryRow = row(page, 'start', 'MEMORY.md');
  await expect(memoryRow.locator('.context-note.is-wide')).toHaveClass(/is-loss/);
  await expect(memoryRow.locator('.context-cut')).toHaveCount(1);

  // The kind only where the path does not say it: a rule under rules/, a topic under memory/ have their
  // trigger alone.
  expect(await rows(page, 'demand')).toEqual([
    '|.claude/rules/api.md|paths: packages/api/**',
    '|packages/api/CLAUDE.md|instructions · when packages/api is read',
    '|~/.claude/projects/…/memory/debug.md|in the index',
    '|~/.claude/projects/…/memory/old.md|outside the index',
  ]);
  // A topic says where it stands in the muted tone of the other rows: no warning.
  await expect(section(page, 'demand').locator('.is-loss')).toHaveCount(0);
  expect(await rows(page, 'config')).toEqual([
    '|~/.claude/settings.json|PostToolUse · Edit · prettier / outputStyle: concise',
    '|.claude/settings.json|PreToolUse · Bash · scripts/guard.sh --strict / SessionStart · startup · scripts/context.sh --brief',
  ]);
  const never = await rows(page, 'never');
  // Every row has its reason, said as a fact.
  for (const item of never) expect(item.split('|')[2], item).not.toBe('');
  // A convention with one file has no count.
  expect(never).toContain('|AGENTS.override.md|not read automatically');
  expect(never.find((item) => item.startsWith('|AGENTS.md|'))).toMatch(
    /^\|AGENTS\.md\|the CLAUDE\.md in .+ takes precedence$/,
  );
  // The lines of MEMORY.md past the cut are said at the start, not again here.
  expect(never.filter((item) => item.includes('MEMORY.md'))).toEqual([]);
  // What the app cannot see of any project is in Help: the view is its five sections.
  await expect(page.locator('.context-section')).toHaveCount(5);
  // The type of the view and of the linked roots: the app's four sizes and two weights.
  const type = await page
    .locator('.context-view, .linked-roots')
    .evaluateAll((roots) =>
      roots.flatMap((root) =>
        [root, ...root.querySelectorAll('*')]
          .filter((item) =>
            [...item.childNodes].some((child) => child.nodeType === 3 && child.textContent!.trim()),
          )
          .map((item) => `${getComputedStyle(item).fontSize} ${getComputedStyle(item).fontWeight}`),
      ),
    );
  for (const item of new Set(type)) expect(item).toMatch(/^(11|12|13|15)px (400|600)$/);

  // A row opens its file in the inspector; the view stays. The lines that do not enter are marked
  // after the last one that does.
  await memoryRow.click();
  await expect(inspectorPath(page)).toHaveAttribute('title', join(memory, 'MEMORY.md'));
  await expect(page.locator('#top-view-mode button').nth(2)).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const cut = page.locator('.inspector .source-cut');
  await expect(cut).toHaveText('Lines 201 to 250: do not enter');
  await expect(cut).toBeInViewport();
  await expect(page.locator('.inspector .source-code > div.is-left-out')).toHaveCount(50);
  // With the inspector open the centre is narrower: the titles go above their rows.
  await settled(page);
  const [title, first] = await Promise.all([
    section(page, 'start').locator('.context-title').boundingBox(),
    section(page, 'start').locator('.context-row').first().boundingBox(),
  ]);
  expect(title!.y + title!.height).toBeLessThanOrEqual(first!.y + 0.5);
  await capture(page, 'claude-code-root.png');
});

test('Codex at the root: the user file, then the chain cut at its ceiling, a dashed line down the ruler, and the cut in the inspector', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 671 });
  await open(page);
  await harness(page, 'Codex').click();
  await expect(page.locator('.context-list[aria-busy="false"]')).toBeVisible();
  expect(await rows(page, 'start')).toEqual([
    '1|~/.codex/AGENTS.md|',
    '2|AGENTS.override.md|cut at the ceiling',
  ]);
  // The ceiling is named once, on the first row, and is one line at the same place on every row.
  await expect(section(page, 'start').locator('.context-note.is-ceiling')).toHaveText([
    'ceiling 32 KB',
  ]);
  const lines = await section(page, 'start')
    .locator('.context-ceiling')
    .evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().x)));
  expect(lines).toHaveLength(2);
  expect(new Set(lines).size).toBe(1);
  // A shut section keeps only its title.
  const title = section(page, 'start').locator('button.context-title');
  await title.click();
  await settled(page);
  expect((await section(page, 'start').locator('.context-rows').boundingBox())!.height).toBe(0);
  await title.click();
  expect(await rows(page, 'never')).toEqual([
    '|AGENTS.md|masked by AGENTS.override.md',
    '|packages/api/AGENTS.md|below the opened folder',
  ]);
  // The word MCP sets the servers apart from the other facts of a config.toml.
  expect(
    (await rows(page, 'config')).find((item) => item.startsWith('|~/.codex/config.toml|')),
  ).toMatch(/\bMCP db\b/);
  // What is not known apart from the rows marks the tab of the harness, its sentence in the tooltip that the
  // keyboard opens too; the other tabs are plain.
  const tab = harness(page, 'Codex');
  await expect(tab).toHaveClass(/is-conditional/);
  await expect(tab).toHaveCSS('text-decoration-style', 'dotted');
  await expect(harness(page, 'Claude Code')).not.toHaveClass(/is-conditional/);
  await tab.focus();
  await expect(page.getByRole('tooltip')).toHaveText(
    'A config.toml sets project_root_markers to other than [".git"]: where the chain starts is not known.',
  );
  await expect(tab).toHaveAttribute('aria-describedby', 'context-tip');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await row(page, 'start', 'AGENTS.override.md').click();
  await expect(inspectorPath(page)).toHaveAttribute('title', join(project, 'AGENTS.override.md'));
  await expect(page.locator('.inspector .source-cut')).toHaveText('Lines 513 to 600: do not enter');
  await capture(page, 'codex-root.png');
});

test('AGENTS.md convention: a file alone at the start is its path and size, with no number, ruler or total', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 671 });
  await open(page);
  await harness(page, 'AGENTS.md convention').click();
  await expect(page.locator('.context-list[aria-busy="false"]')).toBeVisible();
  expect(await rows(page, 'start')).toEqual(['|AGENTS.md|']);
  const start = section(page, 'start');
  await expect(start.locator('.context-size')).toHaveText(/^\d+ B$/);
  await expect(start.locator('.context-ruler')).toHaveCount(0);
  await expect(start.locator('.context-total')).toHaveCount(0);
  // With another row the start has them again.
  await harness(page, 'Codex').click();
  await expect(page.locator('.context-list[aria-busy="false"]')).toBeVisible();
  await expect(section(page, 'start').locator('.context-ruler')).toHaveCount(2);
  await expect(section(page, 'start').locator('.context-total')).toHaveCount(1);
});

test('the folder opened in the explorer is the working directory: its own files enter, and a file of the folder above that a harness may read is a conditional row', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 671 });
  await open(page);
  await page.getByRole('button', { name: 'Expand folder packages' }).click();
  await page.locator('.explorer .tree-item', { hasText: /^api/ }).first().click();
  await expect(page.locator('.breadcrumbs [aria-current="location"]')).toHaveText('api');
  await expect(page.locator('#top-view-mode button').nth(2)).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(harness(page, 'Claude Code')).toHaveAttribute('aria-selected', 'true');
  await expect(row(page, 'start', 'packages/api/CLAUDE.md').locator('.context-number')).toHaveText(
    '6',
  );
  await capture(page, 'claude-code-subfolder.png');
  await harness(page, 'Codex').click();
  expect(await rows(page, 'start')).toEqual(['1|~/.codex/AGENTS.md|', '2|packages/api/AGENTS.md|']);
  await capture(page, 'codex-subfolder.png');
  // No file of the root drops out. With no repository, Codex reads the working folder alone.
  expect(await rows(page, 'never')).toContain(
    '|AGENTS.override.md|only valid in the opened folder',
  );
  // Cursor's documentation does not say whether it reads the files of a folder above: each is a row of the
  // section it would enter, conditional, with no number and no place on the ruler.
  await harness(page, 'Cursor').click();
  await expect(page.locator('.context-list[aria-busy="false"]')).toBeVisible();
  const above =
    'Whether the harness reads it from a folder above the opened one is not documented.';
  for (const path of [/^\.cursor\/rules\/always\.mdc$/, /^AGENTS\.md$/, /^CLAUDE\.md$/])
    await expect(
      section(page, 'start').locator('[data-tip]', {
        has: page.locator('.context-path', { hasText: path }),
      }),
    ).toHaveAttribute('data-tip', new RegExp(above.replace(/\./g, '\\.')));
  await expect(rowOf(page, /^\.claude\/settings\.json$/)).toHaveAttribute(
    'data-tip',
    new RegExp(above.replace(/\./g, '\\.')),
  );
  const rootAgents = section(page, 'start').locator('.context-row', {
    has: page.locator('.context-path', { hasText: /^AGENTS\.md$/ }),
  });
  await expect(rootAgents.locator('.context-number')).toHaveText('');
  await expect(rootAgents.locator('.context-seg')).toHaveCount(0);
  // Every notice names its files, which are rows: none is left to hang on the tab.
  await expect(harness(page, 'Cursor')).not.toHaveClass(/is-conditional/);
  await capture(page, 'cursor-subfolder.png');
  // A file outside the project opens in the inspector: the path and the view keep the folder of the session.
  await linked(page).getByRole('button', { name: 'Expand folder Memory · Claude Code' }).click();
  await linked(page).locator('.tree-file-row', { hasText: 'MEMORY.md' }).click();
  await expect(inspectorPath(page)).toHaveAttribute('title', join(memory, 'MEMORY.md'));
  await expect(page.locator('.breadcrumbs [aria-current="location"]')).toHaveText('api');
  await expect(rootAgents).toHaveAttribute('data-tip', new RegExp(above.replace(/\./g, '\\.')));
});

test('in the Context view the path stays on the folder of the session: a file chosen in the view or in the tree opens in the inspector, also after Back and Forward; a folder moves the session', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 671 });
  await open(page);
  await page.getByRole('button', { name: 'Expand folder packages' }).click();
  await page.locator('.explorer .tree-item', { hasText: /^api/ }).first().click();
  const current = page.locator('.breadcrumbs [aria-current="location"]');
  await expect(current).toHaveText('api');
  const nested = row(page, 'start', 'packages/api/CLAUDE.md');
  // A file outside the project, a file of the folder, a file of the root in the tree.
  for (const [click, path] of [
    [() => row(page, 'start', 'MEMORY.md').click(), join(memory, 'MEMORY.md')],
    [() => nested.click(), join(project, 'packages/api/CLAUDE.md')],
    [
      () => page.locator(`.explorer .tree-item[title="${join(project, 'GEMINI.md')}"]`).click(),
      join(project, 'GEMINI.md'),
    ],
  ] as const) {
    await click();
    await expect(inspectorPath(page)).toHaveAttribute('title', path);
    await expect(current).toHaveText('api');
    await expect(nested).toBeVisible();
  }
  const back = page.getByRole('button', { name: 'Back', exact: true });
  await back.click();
  await expect(inspectorPath(page)).toHaveAttribute(
    'title',
    join(project, 'packages/api/CLAUDE.md'),
  );
  await expect(current).toHaveText('api');
  await back.click();
  await expect(inspectorPath(page)).toHaveAttribute('title', join(memory, 'MEMORY.md'));
  await expect(current).toHaveText('api');
  await page.getByRole('button', { name: 'Forward', exact: true }).click();
  await expect(current).toHaveText('api');
  // Outside the view, the path follows the file.
  await page.locator('#top-view-mode button').nth(0).click();
  await expect(current).toHaveText('CLAUDE.md');
  await page.locator('#top-view-mode button').nth(2).click();
  await expect(current).toHaveText('api');
  // A folder of the path moves the session.
  await page.locator('.breadcrumbs button', { hasText: /^loja$/ }).click();
  await expect(current).toHaveText('loja');
  await expect(nested).toHaveCount(0);
});

test('a conditional row is lighter, its name underlined in dots, and the keyboard opens its tooltip as the mouse does', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 671 });
  await open(page);
  await page.getByRole('button', { name: 'Expand folder packages' }).click();
  await page.locator('.explorer .tree-item', { hasText: /^api/ }).first().click();
  await harness(page, 'Cursor').click();
  await expect(page.locator('.context-list[aria-busy="false"]')).toBeVisible();
  const target = section(page, 'start').locator('button.context-row.is-conditional', {
    has: page.locator('.context-path', { hasText: /^AGENTS\.md$/ }),
  });
  await expect(target).toHaveCount(1);
  const name = target.locator('.context-name');
  await expect(name).toHaveCSS('text-decoration-style', 'dotted');
  const certain = section(page, 'start')
    .locator('button.context-row:not(.is-conditional) .context-name')
    .first();
  const color = (locator: Locator) => locator.evaluate((item) => getComputedStyle(item).color);
  expect(await color(name)).not.toBe(await color(certain));
  // Lighter, but still in a tone that reads.
  expect(await readable(name)).toBeGreaterThanOrEqual(4.5);
  // From the tabs, the Tab key reaches the row, and the tooltip says what it depends on.
  await harness(page, 'Cursor').focus();
  for (let step = 0; step < 40; step++) {
    if (await target.evaluate((item) => item === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
  const tip = page.getByRole('tooltip');
  await expect(tip).toHaveText(
    'Whether the harness reads it from a folder above the opened one is not documented.',
  );
  await expect(target).toHaveAttribute('aria-describedby', 'context-tip');
  // Under the name of the row, inside the window.
  const [tipBox, nameBox] = [(await tip.boundingBox())!, (await name.boundingBox())!];
  expect(tipBox.y).toBeGreaterThanOrEqual(nameBox.y + nameBox.height);
  expect(tipBox.x + tipBox.width).toBeLessThanOrEqual(1512);
  await capture(page, 'conditional-keyboard.png');
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
  await expect(target).not.toHaveAttribute('aria-describedby');
  // The mouse opens it too, and leaving the row closes it.
  await name.hover();
  await expect(tip).toBeVisible();
  await page.mouse.move(5, 600);
  await expect(tip).toHaveCount(0);
  // In Portuguese, the server's sentence comes from the pack.
  await open(page, { lang: 'pt' });
  await page.getByRole('button', { name: 'Expandir pasta packages' }).click();
  await page.locator('.explorer .tree-item', { hasText: /^api/ }).first().click();
  await harness(page, 'Cursor').click();
  await expect(page.locator('.context-list[aria-busy="false"]')).toBeVisible();
  await target.focus();
  await expect(tip).toHaveText(
    'Não está documentado se o harness o lê de uma pasta acima da aberta.',
  );
});

test('does not enter: the files of another convention are one row per convention, with their count when there are several, the reason said once for them', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 671 });
  await open(page);
  await harness(page, 'Antigravity').click();
  await expect(page.locator('.context-list[aria-busy="false"]')).toBeVisible();
  // The rows of a convention: its name, and its count when it has more than one file.
  const conventions = () =>
    section(page, 'never')
      .locator('.context-row.is-convention')
      .evaluateAll((items) =>
        items.map((item) =>
          [
            item.querySelector('.context-name')!.textContent,
            item.querySelector('.context-count')?.textContent,
          ]
            .filter(Boolean)
            .join(' '),
        ),
      );
  expect(await conventions()).toEqual(['CLAUDE.md · 2', '.cursor/rules']);
  const group = section(page, 'never').locator('.context-group').first();
  await expect(group.locator('.context-reason')).toHaveCount(1);
  await expect(group.locator('.context-reason')).toHaveText('not read automatically');
  // The files of a convention are in the tooltip of its row.
  await expect(group.locator('.context-row', { hasText: /^CLAUDE\.md/ })).toHaveAttribute(
    'title',
    'CLAUDE.md\npackages/api/CLAUDE.md',
  );
  // A line runs down the rows that share the reason.
  await expect(group.locator('.context-reason')).toHaveCSS('border-left-style', 'solid');
  await capture(page, 'never-grouped.png');
  await open(page, { lang: 'pt' });
  await harness(page, 'Antigravity').click();
  await expect(page.locator('.context-list[aria-busy="false"]')).toBeVisible();
  expect(await conventions()).toEqual(['CLAUDE.md · 2', '.cursor/rules']);
  await expect(
    section(page, 'never').locator('.context-group').first().locator('.context-reason'),
  ).toHaveText('não é lido automaticamente');
});

test('the inspector names no session inside the view; outside it, in its “…”, the tabs whose table names the file', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 671 });
  await open(page);
  const conventions = async () =>
    (await fileFacts(page)).filter((fact) => fact.startsWith('Conventions'));
  await row(page, 'start', 'docs/conventions.md').click();
  await expect(inspectorPath(page)).toHaveAttribute(
    'title',
    join(project, 'docs', 'conventions.md'),
  );
  expect(await conventions()).toEqual([]);
  await section(page, 'start')
    .locator('.context-row', { has: page.locator('.context-path', { hasText: /^CLAUDE\.md$/ }) })
    .click();
  await expect(inspectorPath(page)).toHaveAttribute('title', join(project, 'CLAUDE.md'));
  expect(await conventions()).toEqual([]);
  // In the Structure, the tabs whose table names the file by its pattern, without how: that is the view's.
  await page.locator('#top-view-mode button').nth(0).click();
  const structure = async (name: RegExp) =>
    page.locator('.structure-row', { hasText: name }).first().locator('.structure-open').click();
  await structure(/^AGENTS\.md/);
  await expect(inspectorPath(page)).toHaveAttribute('title', join(project, 'AGENTS.md'));
  expect(await conventions()).toEqual([
    'Conventions: Claude Code, Codex, Cursor, Antigravity, AGENTS.md',
  ]);
  // Claude Code's table names AGENTS.override.md only to say it never reads it.
  await structure(/^AGENTS\.override\.md/);
  await expect(inspectorPath(page)).toHaveAttribute('title', join(project, 'AGENTS.override.md'));
  expect(await conventions()).toEqual(['Conventions: Codex']);
  // A file no table names has no line.
  await structure(/^docs/);
  await structure(/^conventions\.md/);
  await expect(inspectorPath(page)).toHaveAttribute(
    'title',
    join(project, 'docs', 'conventions.md'),
  );
  expect(await conventions()).toEqual([]);
});

test('the section titles scroll with their rows, so none covers a row', async ({ page }) => {
  await page.setViewportSize({ width: 749, height: 396 });
  await open(page);
  for (const name of ['description', 'demand', 'config', 'never']) await rows(page, name);
  await settled(page);
  const scroller = page.locator('.context-scroll');
  for (const delta of [45, 37, 71]) {
    await scroller.evaluate((element, by) => element.scrollBy(0, by), delta);
    const overlaps = await scroller.evaluate((element) => {
      const view = element.getBoundingClientRect();
      const boxes = (selector: string) =>
        [...element.querySelectorAll(selector)]
          .map((item) => item.getBoundingClientRect())
          .filter((box) => box.bottom > view.top && box.top < view.bottom && box.height > 0);
      const rowBoxes = boxes('.context-body:not(.is-shut) .context-row');
      return boxes('.context-heading').flatMap((heading) =>
        rowBoxes
          .filter(
            (box) => Math.min(box.bottom, heading.bottom) - Math.max(box.top, heading.top) > 0.5,
          )
          .map((box) => [heading.top, box.top]),
      );
    });
    expect(overlaps, `after ${delta} px`).toEqual([]);
  }
  await capture(page, 'scrolled-749.png');
});

test('the sections open by default, and stay as left when the view is left and entered again; an empty one is a faded title', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 671 });
  await open(page);
  const title = (name: string) => section(page, name).locator('button.context-title');
  for (const name of ['start', 'demand', 'config', 'never'])
    await expect(title(name)).toHaveAttribute('aria-expanded', 'true');
  // Claude Code has no skill, agent or command in this project: the title alone, faded, with no arrow.
  const empty = section(page, 'description');
  await expect(empty).toHaveClass(/is-empty/);
  await expect(empty.locator('button')).toHaveCount(0);
  await expect(empty.locator('.context-chevron')).toHaveCount(0);
  await expect(empty.locator('.context-title')).toHaveText('Description only');
  await expect(empty.locator('.context-title')).toHaveCSS('font-weight', '400');
  expect(await readable(empty.locator('.context-title'))).toBeGreaterThanOrEqual(4.5);
  await title('start').click();
  await title('config').click();
  await page.locator('#top-view-mode button').nth(1).click();
  await page.locator('#top-view-mode button').nth(2).click();
  await expect(title('start')).toHaveAttribute('aria-expanded', 'false');
  await expect(title('config')).toHaveAttribute('aria-expanded', 'false');
  await expect(title('never')).toHaveAttribute('aria-expanded', 'true');
  await capture(page, 'sections-shut-1512.png');
  await title('start').click();
  await title('config').click();
});

test("a base's files are not the project's: the map groups them under the base's name, the Audit under its heading, and the counts leave them out", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 671 });
  await open(page);
  // The map of the folder: what CLAUDE.md points to above the project is a group of its own.
  await page.locator('#top-view-mode button').nth(1).click();
  const listed = page.locator('.outside-box .outside-group[data-kind="listed"]');
  await expect(listed).toHaveCount(1);
  await expect(listed).toContainText('Above the project · Claude Code · 1');
  // The file by its path in the base, as the explorer lists it.
  await expect(listed).not.toContainText(home);
  await capture(page, 'folder-map-listed.png');
  // The map of CLAUDE.md: the file above sits in the group of its base, not among the references outside.
  await page.locator('.folder-map .file-tile', { hasText: 'CLAUDE.md' }).first().click();
  await expect(page.locator('.folder-map')).toHaveCount(0);
  const baseGroup = page.locator('.react-flow__node', {
    hasText: 'Above the project · Claude Code',
  });
  await expect(baseGroup).toHaveCount(1);
  await expect(baseGroup.locator('.root-title strong')).toHaveAttribute('title', join(home, 'w'));
  await expect(
    page.locator('.react-flow__node', { hasText: 'References outside this context' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Fit the map' }).click();
  await capture(page, 'map-listed.png');

  // The Audit: the memory topic no file reaches, under the heading of its base, by its name there.
  await page.locator('.dock-tools button[aria-label="Audit"]').click();
  await page.getByRole('tab', { name: /^Info/ }).click();
  const heading = page.locator('.audit-project', { hasText: 'Memory · Claude Code' });
  await expect(heading).toBeVisible();
  await expect(
    heading.locator('xpath=following::*[contains(@class,"audit-file")][1]'),
  ).toContainText('old.md');

  // The counts are of the project: its 11 files, none of the 8 of the bases.
  await openSummary(page, 'scan');
  await expect(summaryTotal(page, 'files')).toHaveText('11');
  await closeSummary(page);
  const classes = page.getByLabel('File class').locator('option');
  await expect(classes.first()).toHaveText('All · 11');
  // Only the classes the project has: no "Memory · 0" beside the memory listed at the foot.
  const options = await classes.allTextContents();
  expect(options.some((text) => text.startsWith('Memory'))).toBe(false);
  for (const text of options) expect(text).not.toMatch(/ · 0$/);
  // Changes and Home: the files of the bases are no change of the project, and none of its files.
  await page.getByRole('button', { name: 'Changes', exact: true }).click();
  await expect(page.locator('.changes-empty')).toHaveText('No changes.');
  await page.goto(`${server.url}/?lang=en`);
  await expect(
    page.locator('.home-row.is-folder .structure-count > [aria-hidden]').first(),
  ).toHaveText('11');
});

test('the small window, in Portuguese and in both themes: the rows, the cut in the inspector and the linked roots stay readable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 749, height: 396 });
  for (const theme of ['dark', 'light']) {
    await open(page, { lang: 'pt', theme });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(section(page, 'never').locator('.context-title')).toHaveText('Não entra');
    await expect(harness(page, 'Convenção do AGENTS.md')).toBeVisible();
    const memoryRow = row(page, 'start', 'MEMORY.md');
    await expect(memoryRow.locator('.context-path')).toBeVisible();
    for (const locator of [
      memoryRow.locator('.context-name'),
      memoryRow.locator('.context-size'),
      memoryRow.locator('.context-note.is-narrow'),
    ] as Locator[])
      expect(await readable(locator), theme).toBeGreaterThanOrEqual(4.5);
    await capture(page, `small-${theme}.png`);
    await memoryRow.click();
    const cut = page.locator('.inspector .source-cut');
    await expect(cut).toHaveText('Linhas 201 a 250: não entram');
    await expect(cut).toBeInViewport();
    // Bringing the cut into view moves only the text: the window stays where it was.
    await settled(page);
    const inspector = (await page.locator('.inspector').boundingBox())!;
    expect(inspector.x + inspector.width).toBeLessThanOrEqual(749);
    await expect(page.locator('.brand-mark').first()).toBeInViewport({ ratio: 1 });
    expect(await readable(cut), theme).toBeGreaterThanOrEqual(4.5);
    await capture(page, `small-cut-${theme}.png`);
  }
  // At the large size the reasons are whole, in both themes.
  await page.setViewportSize({ width: 1512, height: 671 });
  for (const theme of ['dark', 'light']) {
    await open(page, { lang: 'pt', theme });
    await expect(linked(page)).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Ligadas a loja' })).toBeVisible();
    expect(await rows(page, 'demand')).toContain(
      '|~/.claude/projects/…/memory/old.md|fora do índice',
    );
    const reason = row(page, 'demand', 'old.md').locator('.context-text');
    expect(await readable(reason), theme).toBeGreaterThanOrEqual(4.5);
    const precedence = section(page, 'never').locator('.context-reason', {
      hasText: /^o CLAUDE\.md em .+ tem precedência$/,
    });
    await expect(precedence).not.toHaveCount(0);
    expect(
      await precedence
        .locator('span')
        .first()
        .evaluate((item) => item.scrollWidth <= item.clientWidth),
    ).toBe(true);
    await capture(page, `large-pt-${theme}.png`);
  }
});

test('the small window: the ceiling and the cut fit or give way with their whole text in a tooltip, as a cut tab, and the inspector has no line of the session', async ({
  page,
}) => {
  await page.setViewportSize({ width: 749, height: 396 });
  await open(page);
  await harness(page, 'Codex').click();
  await expect(page.locator('.context-list[aria-busy="false"]')).toBeVisible();
  // The name of the ceiling is whole where it shows, and the ruler does not repeat it in a tooltip.
  const ceiling = section(page, 'start').locator('.context-note.is-ceiling');
  if (await ceiling.isVisible())
    expect(
      await ceiling.evaluate(
        (item) =>
          item.scrollWidth <= item.clientWidth &&
          item.getBoundingClientRect().right <=
            item.closest('.context-row')!.getBoundingClientRect().right,
      ),
    ).toBe(true);
  await expect(section(page, 'start').locator('.context-ruler').first()).not.toHaveAttribute(
    'title',
  );
  // The cut of a file goes beside its name; the tooltip of the path is the path alone.
  const override = row(page, 'start', 'AGENTS.override.md');
  await expect(override.locator('.context-note.is-narrow')).toHaveText('cut at the ceiling');
  await expect(override.locator('.context-note.is-narrow')).toBeVisible();
  await expect(override.locator('.context-path')).toHaveAttribute(
    'title',
    join(project, 'AGENTS.override.md'),
  );
  await capture(page, 'small-codex.png');

  await harness(page, 'Claude Code').click();
  await row(page, 'start', 'MEMORY.md').click();
  await expect(inspectorPath(page)).toHaveAttribute('title', join(memory, 'MEMORY.md'));
  await settled(page);
  const bar = await page.evaluate(() => {
    const view = document.querySelector('.context-view')!.getBoundingClientRect();
    const tabs = document.querySelector('.context-tabs')!;
    return {
      room: view.right - tabs.getBoundingClientRect().right,
      scrolls: tabs.scrollWidth > tabs.clientWidth,
    };
  });
  expect(bar.room).toBeGreaterThanOrEqual(0);
  expect(bar.scrolls).toBe(false);
  const memoryRow = row(page, 'start', 'MEMORY.md');
  await expect(memoryRow.locator('.context-note.is-narrow')).toBeVisible();
  await expect(memoryRow.locator('.context-path')).toHaveAttribute(
    'title',
    join(memory, 'MEMORY.md'),
  );
  // The name of the file gives way last.
  expect(
    await memoryRow
      .locator('.context-name')
      .evaluate((item) => item.scrollWidth <= item.clientWidth),
  ).toBe(true);
  expect((await fileFacts(page)).filter((fact) => fact.startsWith('Conventions'))).toEqual([]);
  await capture(page, 'small-inspector.png');
  // A narrower window cuts the last tab: under the pointer its name is whole in the tooltip, and a
  // whole one has none.
  const cut = () =>
    page
      .locator('.context-tabs [role="tab"]')
      .evaluateAll((items) =>
        items.filter((item) => item.scrollWidth > item.clientWidth).map((item) => item.textContent),
      );
  for (let width = 720; width >= 480 && !(await cut()).length; width -= 30)
    await page.setViewportSize({ width, height: 396 });
  expect(await cut()).toEqual(['AGENTS.md convention']);
  for (const name of ['Claude Code', 'AGENTS.md convention']) {
    await harness(page, name).hover();
    if (name === 'AGENTS.md convention') await expect(page.getByRole('tooltip')).toHaveText(name);
    else await expect(page.getByRole('tooltip')).toHaveCount(0);
  }
});

test('the linked roots: no row shows above their heading while the group scrolls', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 671 });
  await open(page);
  const group = linked(page);
  const shut = group.locator('button.tree-directory-toggle[aria-expanded="false"]');
  while (await shut.count()) await shut.first().click();
  for (const delta of [7, 13, 37]) {
    const above = await group.evaluate((box, by) => {
      box.scrollBy(0, by);
      const top = box.getBoundingClientRect().top + box.clientTop;
      const heading = box.querySelector('.linked-heading')!.getBoundingClientRect().top;
      return [...box.querySelectorAll('.tree-directory-row, .tree-file-row')]
        .map((item) => item.getBoundingClientRect())
        .map((item) => Math.min(item.bottom, heading) - Math.max(item.top, top))
        .filter((height) => height > 0.5);
    }, delta);
    expect(above, `after ${delta} px`).toEqual([]);
  }
});

// Last: it changes the files of two bases.
test('the linked roots: each base with the files the harness reads, opened in the inspector with Edit; a configuration file shows only its facts until its base allows editing; each base asks for its own permission, and MEMORY.md and the user settings.json are saved', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 671 });
  await open(page);
  const group = linked(page);
  await expect(group.locator('.linked-name')).toHaveText([
    'Memory · Claude Code',
    'Above the project · Claude Code',
    'User · Claude Code, Cursor',
    'User · Codex, Cursor',
    'User · Cursor',
  ]);
  await group.getByRole('button', { name: 'Expand folder Memory · Claude Code' }).click();
  await expect(group.locator('.tree-file-row')).toHaveText(['debug.md', 'MEMORY.md', 'old.md']);
  await group.locator('.tree-file-row', { hasText: 'MEMORY.md' }).click();
  await expect(inspectorPath(page)).toHaveAttribute('title', join(memory, 'MEMORY.md'));
  // The centre stays: a file outside the projects has no view of its own.
  await expect(page.locator('.context-view')).toBeVisible();
  await capture(page, 'linked-roots.png');

  await page.locator('.inspector .edit-button').click();
  const memoryDialog = page.getByRole('dialog', {
    name: 'Allow the app to save the documents of Memory · Claude Code?',
  });
  await expect(memoryDialog.locator('code.edit-dialog-path')).toHaveText(memory);
  // The memory has no JSON file: nothing is said of credentials.
  await expect(memoryDialog).not.toContainText('credentials');
  await capture(page, 'permission-memory.png');
  await memoryDialog.getByRole('button', { name: 'Allow editing', exact: true }).click();
  const memoryText = page.getByRole('textbox', { name: 'Text of MEMORY.md', exact: true });
  await expect(memoryText).toBeVisible();
  await memoryText.press('Control+End');
  await page.keyboard.type('\n- note new');
  await page.keyboard.press('Control+s');
  await expect(page.locator('.inspector .editor-status').first()).toContainText('Saved');
  expect(readFileSync(join(memory, 'MEMORY.md'), 'utf8').endsWith('- note 248\n- note new')).toBe(
    true,
  );
  await expect(row(page, 'start', 'MEMORY.md').locator('.context-note.is-wide')).toHaveText(
    '200 of 251 lines enter',
  );

  // The configuration files of the bases: before their base's permission, only the facts the scan
  // read of them, and their text is never asked for.
  const asked: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/content') asked.push(url.searchParams.get('path') ?? '');
  });
  await group.getByRole('button', { name: 'Expand folder User · Claude Code, Cursor' }).click();
  await group.locator('.tree-file-row', { hasText: 'settings.json' }).click();
  await expect(inspectorPath(page)).toHaveAttribute(
    'title',
    join(home, '.claude', 'settings.json'),
  );
  await expect(page.locator('.inspector .listed-facts li')).toHaveText([
    'PostToolUse · Edit · prettier',
    'outputStyle: concise',
  ]);
  await expect(page.locator('.inspector [role="alert"]')).toHaveCount(0);
  await capture(page, 'settings-before-permission.png');
  await group.getByRole('button', { name: 'Expand folder User · Codex, Cursor' }).click();
  await group.locator('.tree-file-row', { hasText: 'config.toml' }).click();
  await expect(inspectorPath(page)).toHaveAttribute('title', join(home, '.codex', 'config.toml'));
  await expect(page.locator('.inspector .listed-facts li')).toHaveText([
    'MCP servers: db',
    'project_root_markers: .git, .hg',
  ]);
  await expect(page.locator('.inspector .edit-button')).toHaveAttribute('aria-disabled', 'true');
  await group.getByRole('button', { name: 'Expand folder User · Cursor' }).click();
  await group.locator('.tree-file-row', { hasText: 'mcp.json' }).click();
  await expect(inspectorPath(page)).toHaveAttribute('title', join(home, '.cursor', 'mcp.json'));
  await expect(page.locator('.inspector .listed-facts li')).toHaveText(['MCP servers: docs']);
  await expect(page.locator('.inspector .edit-button')).toBeVisible();
  // Nowhere on the page, in no attribute: no value of the env or of the headers.
  await harness(page, 'Cursor').click();
  // The servers of an MCP file go without the word MCP, which its name says.
  expect(await rows(page, 'config')).toContain('|~/.cursor/mcp.json|docs');
  await harness(page, 'Claude Code').click();
  await rows(page, 'config');
  expect(await page.content()).not.toContain('not-for-the-screen');
  expect(asked.filter((path) => /\.(json|toml)$/.test(path))).toEqual([]);

  // With the permission of its base, the editor opens with the text.
  await group.locator('.tree-file-row', { hasText: 'settings.json' }).click();
  await page.locator('.inspector .edit-button').click();
  const userDialog = page.getByRole('dialog', {
    name: 'Allow the app to save the documents of User · Claude Code, Cursor?',
  });
  await expect(userDialog.locator('code.edit-dialog-path')).toHaveText(join(home, '.claude'));
  // Its settings.json shows its whole text, env included, only in the editor.
  await expect(userDialog).toContainText(
    'JSON files here can hold credentials, and the editor shows their whole text.',
  );
  await userDialog.getByRole('button', { name: 'Allow editing', exact: true }).click();
  const settingsText = page.getByRole('textbox', { name: 'Text of settings.json', exact: true });
  await expect(settingsText).toHaveValue(/not-for-the-screen/);
  await capture(page, 'settings-after-permission.png');
  await settingsText.fill('{\n  "outputStyle": "plain"\n}\n');
  await page.keyboard.press('Control+s');
  await expect(page.locator('.inspector .editor-status').first()).toContainText('Saved');
  expect(JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'))).toEqual({
    outputStyle: 'plain',
  });
  // The reading after the save gives the new facts.
  await expect
    .poll(() => rows(page, 'config'))
    .toContain('|~/.claude/settings.json|outputStyle: plain');

  // Both bases are on in the bottom bar, counted as folders and each turned off by its name.
  await expect(page.locator('.status-bar [data-key="editing"]')).toHaveText(
    'Editing on: 2 folders',
  );
  await page.locator('.status-bar [data-key="editing"]').click();
  await expect(
    page.getByRole('menuitem', { name: 'Turn off editing in Memory · Claude Code' }),
  ).toBeVisible();
  await expect(
    page.getByRole('menuitem', { name: 'Turn off editing in User · Claude Code, Cursor' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
});

/** A server of this test only: `--port 0`, the synthetic HOME, the URL printed at start. */
test('a SessionStart hook whose matcher is a regular expression is a conditional row whose only tooltip is its condition, as a conditional file; a hook of a plain matcher keeps its command and file in its tooltip', async ({
  page,
}) => {
  const other = join(home, 'w', 'ganchos');
  const settings = join(other, '.claude', 'settings.json');
  writeTree(other, {
    'CLAUDE.md': '# Hooks\n',
    '.claude/settings.json': JSON.stringify({
      hooks: {
        SessionStart: [
          { matcher: '^resume', hooks: [{ type: 'command', command: 'echo regex' }] },
          { matcher: 'startup', hooks: [{ type: 'command', command: 'echo plain' }] },
        ],
      },
    }),
  });
  const { token } = await (await fetch(`${server.url}/api/session`)).json();
  const post = (route: string, body: object) =>
    fetch(`${server.url}/api/${route}`, {
      method: 'POST',
      headers: { 'X-AAE-Token': token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  expect((await post('open', { path: other })).status).toBe(200);
  try {
    await page.goto(`${server.url}/?lang=en`);
    await enterProject(page, 'ganchos');
    await page.locator('#top-view-mode button').nth(2).click();
    await harness(page, 'Claude Code').click();
    await expect(page.locator('.context-list[aria-busy="false"]')).toBeVisible();
    const hook = (command: string) =>
      section(page, 'start').locator('.context-row', {
        has: page.locator('.context-path.is-command', { hasText: command }),
      });
    const conditional = hook('echo regex');
    await expect(conditional).toHaveClass(/is-conditional/);
    // No native tooltip on the row or inside it: the app's tooltip alone says the condition.
    expect(
      await conditional.evaluate(
        (row) =>
          [row, ...row.querySelectorAll('*')].filter((item) => item.hasAttribute('title')).length,
      ),
    ).toBe(0);
    await conditional.focus();
    await expect(page.getByRole('tooltip')).toHaveText(
      'Its matcher is a regular expression, which the app does not evaluate.',
    );
    await expect(hook('echo plain')).not.toHaveClass(/is-conditional/);
    await expect(hook('echo plain').locator('.context-path')).toHaveAttribute(
      'title',
      `echo plain\n${settings}`,
    );
  } finally {
    await post('forget', { path: other, close: true });
  }
});

async function startServer(state: string) {
  const child = spawn('python3', ['server/main.py', '--port', '0', '--state-dir', state], {
    cwd: process.cwd(),
    env: ownServerEnv(state, home),
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const url = await new Promise<string>((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`The server did not start: ${output}`)), 20000);
    child.stdout!.on('data', (chunk) => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`The server stopped (${code}): ${output}`));
    });
  });
  return { child, url };
}
async function stopServer(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGTERM');
  await exited;
}
