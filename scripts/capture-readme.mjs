// Generates the README screenshots from a small synthetic agent, in an isolated server.
// Usage: npm run build && node scripts/capture-readme.mjs
// Output: test-results/readme/{structure,observation,audit,context}-{dark,light}.png (ignored by Git).
// The fixture lives in a temporary directory with a neutral name; check the images before promoting one.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chromium, expect } from '@playwright/test';

const files = {
  'AGENTS.md': `# Documentation assistant

Answers questions about the Example project and keeps the documents up to date.

## How to work

- Before writing, read the [style guide](docs/style-guide.md).
- To review a text, follow the skill \`skills/review-text/SKILL.md\`.
- The preferences of whoever asks are in [memory](memory/preferences.md).
- The launch plan is in [docs/launch.md](docs/launch.md).
- When done, record it in the [change log](docs/change-log.md).
`,
  'skills/review-text/SKILL.md': `---
name: review-text
description: Reviews a short text following the style guide.
---

# Review text

1. Read the [style guide](../../docs/style-guide.md).
2. Point out the passages that depart from it.
3. Save what you learned in [memory](../../memory/preferences.md).
`,
  'memory/preferences.md': `# Preferences

- Short texts, in plain language.
- Follows the [style guide](../docs/style-guide.md) in everything.
`,
  'docs/style-guide.md': `# Style guide

Short sentences, active voice, one subject per paragraph.

Ready-made examples are in [examples](examples.md).
`,
  'docs/launch.md': `# Launch plan

1. Review the [style guide](style-guide.md).
2. Prepare the notes in [release-notes.md](release-notes.md).
`,
  // What Claude Code loads by itself, for the Context view: an import, a skill, a rule with paths and two hooks.
  'CLAUDE.md': `@AGENTS.md

Publish only through the \`publish\` skill.
`,
  '.claude/skills/publish/SKILL.md': `---
name: publish
description: Publishes the documents once the launch plan is done.
---

# Publish

1. Go through the [launch plan](../../../docs/launch.md).
2. Run \`scripts/check-links.sh\` and fix what it reports.
`,
  '.claude/rules/docs.md': `---
paths:
  - "docs/**/*.md"
---

# Writing in docs/

Follow the [style guide](../../docs/style-guide.md).
`,
  '.claude/settings.json': `{
  "hooks": {
    "SessionStart": [
      { "matcher": "startup", "hooks": [{ "type": "command", "command": "scripts/today.sh" }] }
    ],
    "PostToolUse": [
      { "matcher": "Edit", "hooks": [{ "type": "command", "command": "scripts/check-links.sh" }] }
    ]
  }
}
`,
  '.claude/agents/reviewer.md': `---
description: Reviews a document against the style guide before it is published.
---

Read the [style guide](../../docs/style-guide.md) and list what departs from it.
`,
  'scripts/today.sh': '#!/bin/sh\ndate +%F\n',
  'scripts/check-links.sh': '#!/bin/sh\nexit 0\n',
};

// A fixed, neutral path (the inspector shows absolute paths); it is removed at the end.
const base = join(tmpdir(), 'aae-capture');
if (existsSync(base))
  throw new Error(`${base} already exists: delete it before generating the captures.`);
const root = join(base, 'example', 'agent');
for (const [name, text] of Object.entries(files)) {
  mkdirSync(dirname(join(root, name)), { recursive: true });
  writeFileSync(join(root, name), text, { mode: name.endsWith('.sh') ? 0o755 : 0o644 });
}
const state = join(base, 'state');
const out = join('test-results', 'readme');
mkdirSync(out, { recursive: true });

const executablePath =
  process.env.AAE_CHROMIUM || ['/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync);
const server = spawn('python3', ['server/main.py', '--port', '0', '--state-dir', state], {
  stdio: ['ignore', 'pipe', 'ignore'],
  env: { ...process.env, HOME: join(base, 'home') },
});
const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
try {
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The temporary server did not start.')), 10000);
    server.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`The server exited: ${code}`));
    });
    server.stdout.on('data', (chunk) => {
      const match = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    });
  });
  // The layout says whether the inspector starts open.
  const start = async (toggle, viewport, layout) => {
    const context = await browser.newContext({
      baseURL: url,
      viewport,
      storageState: {
        cookies: [],
        origins: [
          {
            origin: url,
            localStorage: [
              { name: 'aae-layout', value: JSON.stringify(layout) },
              // The first-run tour would open on the first view of the project.
              { name: 'aae-tour', value: 'seen' },
            ],
          },
        ],
      },
    });
    const page = await context.newPage();
    await page.goto(url);
    const { token } = await (await page.request.get('/api/session')).json();
    const opened = await page.request.post('/api/open', {
      headers: { 'X-AAE-Token': token },
      data: { path: root },
    });
    if (opened.status() !== 200) throw new Error(`Opening the project failed: ${opened.status()}`);
    await page.reload();
    // The app opens on Home, the list of projects; its row enters the project.
    await page.locator('.home-row.is-folder .structure-open').first().click();
    await expect(page.locator('.home-list')).toHaveCount(0);
    // The three missing targets of the fixture: the scan is complete and is the expected one.
    await expect(page.getByRole('button', { name: 'Audit', exact: true })).toHaveText('Audit · 3');
    if (toggle) {
      await page.locator('.app-header').getByRole('button', { name: 'More', exact: true }).click();
      await page
        .getByRole('menu', { name: 'More' })
        .getByRole('menuitem', { name: toggle, exact: true })
        .click();
    }
    const mode = async (name) => {
      const button = page.locator('#top-view-mode').getByRole('button', { name });
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'true');
    };
    return { context, page, mode };
  };
  for (const [theme, toggle] of [
    ['dark', null],
    ['light', 'Switch to light theme'],
  ]) {
    // Selecting a file does not open the inspector by itself (one click changes one thing), so the saved
    // layout opens it, as a person who keeps it open would have it.
    const { context, page, mode } = await start(
      toggle,
      { width: 1536, height: 960 },
      { inspector: true, bottom: false },
    );
    const select = async (query, name, relative) => {
      await page.keyboard.press('Control+k');
      await page.getByLabel('Search files').fill(query);
      await page.locator('.search-results button', { hasText: name }).first().click();
      await expect(page.locator('.inspector .inspector-head h2')).toHaveAttribute(
        'title',
        new RegExp(`(^|/)${relative.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
      );
      await page.getByLabel('Clear search').click();
      await page.waitForTimeout(800);
    };
    await select('AGENTS', 'AGENTS.md', 'AGENTS.md');
    await mode(/^Structure of /);
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(out, `structure-${theme}.png`) });

    // The README image is the map of the file, opened from its card in the folder's map.
    await select('docs/launch', 'launch.md', 'docs/launch.md');
    await mode(/^Map of /);
    await page.locator('.folder-map .file-tile.item-tile.focused').first().click();
    await expect(page.locator('.folder-map')).toHaveCount(0);
    // The observations open in a box over the text, from their count on the name line.
    await page.locator('.inspector .observations-open').click();
    await expect(page.locator('.inspector .observations-popover')).toContainText('Broken reference');
    // Its line opens what the observation says: the excerpt, where the target was looked for and the actions.
    await page.locator('.inspector .observations-popover').getByText('release-notes.md').click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(out, `observation-${theme}.png`) });

    await page.getByRole('button', { name: 'Audit', exact: true }).first().click();
    await page.waitForTimeout(1000);
    await page.screenshot({ path: join(out, `audit-${theme}.png`) });
    await context.close();

    // The Context view of the root, with no file chosen, in a window low enough for its five sections.
    const shorter = await start(
      toggle,
      { width: 1280, height: 600 },
      { inspector: false, bottom: false },
    );
    await shorter.mode(/^Context of /);
    await expect(shorter.page.getByRole('tab', { name: 'Claude Code' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(shorter.page.locator('.context-view')).toContainText('no name');
    await shorter.page.waitForTimeout(800);
    await shorter.page.screenshot({ path: join(out, `context-${theme}.png`) });
    await shorter.context.close();
  }
} finally {
  await browser.close();
  if (server.exitCode === null) {
    server.kill('SIGINT');
    await once(server, 'exit');
  }
  rmSync(base, { recursive: true, force: true });
}
console.log(`Captures in ${out}/`);
