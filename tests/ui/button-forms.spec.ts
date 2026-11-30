// The forms of the buttons of the inspector's action row and of the bars: one action with a frame at a time
// (Edit in the plain form of the dialogs, Save the primary), the others without a frame. The frameless ones of
// the inspector and of both bars are one family: on hover a 1 px frame in the colour of the lines instead of a
// plate, and nothing moves; pressed and open keep the plate.
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { begin, compositionProject, pickFile, still } from './edit-helpers';
import { runMoreAction } from './more-menu';

const NONE = 'rgba(0, 0, 0, 0)';

async function theme(page: Page, name: 'dark' | 'light') {
  if ((await page.locator('html').getAttribute('data-theme')) !== name)
    await runMoreAction(page, name === 'light' ? 'Ativar tema claro' : 'Ativar tema escuro');
  await expect(page.locator('html')).toHaveAttribute('data-theme', name);
}

/** The frame, plate, inner frame and box of a button, as drawn. */
const look = (locator: Locator) =>
  locator.evaluate((node) => {
    const css = getComputedStyle(node);
    const box = node.getBoundingClientRect();
    return {
      frame: css.borderTopColor,
      frameWidth: css.borderTopWidth,
      plate: css.backgroundColor,
      inner: css.boxShadow,
      box: [box.x, box.y, box.width, box.height],
    };
  });

/** The boxes of every button of a region: what must not move when one of them is hovered. */
const boxes = (region: Locator) =>
  region.evaluate((node) =>
    [...node.querySelectorAll('button')].map((button) => {
      const box = button.getBoundingClientRect();
      return [box.x, box.y, box.width, box.height];
    }),
  );

/** The colour of the lines (`--line`) and the plain button of the dialogs, in the current theme. */
const reference = (page: Page) =>
  page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--line)';
    const plain = document.createElement('button');
    plain.textContent = 'Cancel';
    document.body.append(probe, plain);
    const line = getComputedStyle(probe).color;
    const css = getComputedStyle(plain);
    const result = { line, plain: { frame: css.borderTopColor, plate: css.backgroundColor } };
    probe.remove();
    plain.remove();
    return result;
  });

/** Moves the pointer over `target` and returns its look and the boxes of the region, then moves it away. */
async function hovered(page: Page, target: Locator, region: Locator) {
  await target.hover();
  const now = { look: await look(target), boxes: await boxes(region) };
  await page.mouse.move(2, 400);
  return now;
}

test('inspector actions: Edit is the plain button where the name starts; Close editor, Show changes and the “…” have no frame and take one on hover', async ({
  page,
}) => {
  const { close } = await begin(page, { width: 1536, height: 960 });
  const row = page.locator('.inspector-identity .endpoint-actions');
  const edit = row.locator('.edit-button');
  const more = row.locator('.endpoint-more');
  const tabs = page.locator('.inspector .inspector-tabs');
  const nameX = (await page.locator('.inspector-identity h2').boundingBox())!.x;
  const tabsTop = (await tabs.boundingBox())!.y;
  await page.mouse.move(2, 400);
  for (const name of ['dark', 'light'] as const) {
    await theme(page, name);
    await page.mouse.move(2, 400);
    const { line, plain } = await reference(page);
    const editRest = await look(edit);
    expect(editRest.frame, `${name}: Edit has the frame of the plain button`).toBe(plain.frame);
    expect(editRest.plate, `${name}: Edit has the plate of the plain button`).toBe(plain.plate);
    expect(editRest.frame).not.toBe(NONE);
    expect(editRest.box[0], `${name}: the box of Edit starts where the name starts`).toBe(nameX);
    expect(editRest.box[3]).toBe(28);
    const moreRest = await look(more);
    expect([moreRest.frame, moreRest.plate], `${name}: the “…” has no frame`).toEqual([NONE, NONE]);
    const before = await boxes(row);
    const over = await hovered(page, more, row);
    expect(over.look.frame, `${name}: hover draws the frame`).toBe(line);
    expect(over.look.frameWidth).toBe('1px');
    expect(over.look.plate, `${name}: and no plate`).toBe(NONE);
    expect(over.boxes, `${name}: nothing moves`).toEqual(before);
    expect((await tabs.boundingBox())!.y).toBe(tabsTop);
  }
  // Editing: Save, the primary, where Edit was; Close editor and Show changes without a frame.
  await edit.click();
  const text = page.locator('.editor-text');
  await expect(text).toBeVisible();
  await still(page);
  await expect(row.locator('button')).toHaveText(['Gravar', 'Fechar editor', 'Ver mudanças']);
  const save = row.locator('.edit-save');
  const closeEditor = row.locator('.edit-close');
  const marks = row.locator('.edit-marks');
  expect((await look(save)).box[0]).toBe(nameX);
  expect((await tabs.boundingBox())!.y).toBe(tabsTop);
  await text.press('Control+End');
  await page.keyboard.type('x');
  await expect(marks).not.toHaveAttribute('aria-disabled', 'true');
  for (const name of ['light', 'dark'] as const) {
    await theme(page, name);
    await page.mouse.move(2, 400);
    const { line } = await reference(page);
    for (const button of [closeEditor, marks]) {
      const rest = await look(button);
      expect([rest.frame, rest.plate], `${name}: no frame at rest`).toEqual([NONE, NONE]);
      expect(rest.box[3]).toBe(28);
      const before = await boxes(row);
      const over = await hovered(page, button, row);
      expect([over.look.frame, over.look.plate], `${name}: a frame on hover, no plate`).toEqual([
        line,
        NONE,
      ]);
      expect(over.boxes, `${name}: nothing moves`).toEqual(before);
    }
  }
  // Pressed, Show changes keeps its plate, also under the pointer, without the frame.
  await marks.click();
  await expect(marks).toHaveAttribute('aria-pressed', 'true');
  const pressed = await look(marks);
  expect(pressed.frame).toBe(NONE);
  expect(pressed.plate).not.toBe(NONE);
  await page.mouse.move(2, 400);
  expect((await look(marks)).plate).toBe(pressed.plate);
  await marks.click();
  await expect(marks).toHaveAttribute('aria-pressed', 'false');
  await close();
});

test('bars: the icon buttons, Rescan, the menus, the tools and the scan summary take the same frame on hover as the inspector, with no plate and nothing moving; an open menu and the pressed explorer button keep their plate', async ({
  page,
}) => {
  const { close } = await begin(page, { width: 1536, height: 960 });
  const header = page.locator('.app-header');
  const footer = page.locator('.app-footer');
  const targets: [string, Locator, Locator][] = [
    ['Rescan', header.locator('.reread-button'), header],
    ['Projects', header.locator('#projects-menu-button'), header],
    ['More', header.locator('#more-menu-button'), header],
    [
      'Audit',
      page.locator('.dock-tools').getByRole('button', { name: 'Auditoria', exact: true }),
      footer,
    ],
    ['scan summary', page.locator('#status-summary-button'), footer],
    ['Editing on', footer.locator('.status-editing'), footer],
    // Icon buttons of the top bar: Back (enabled once the file was chosen) and Home.
    [
      'Back',
      header.locator('.history-controls .icon-button:not(.explorer-toggle)').first(),
      header,
    ],
    ['Home', header.getByRole('button', { name: 'Início', exact: true }), header],
  ];
  for (const name of ['dark', 'light'] as const) {
    await theme(page, name);
    await page.mouse.move(2, 400);
    const { line } = await reference(page);
    const inspector = await hovered(
      page,
      page.locator('.inspector-identity .endpoint-more'),
      page.locator('.inspector-identity'),
    );
    expect(inspector.look.frame).toBe(line);
    for (const [label, target, region] of targets) {
      await expect(target, label).toBeVisible();
      const rest = await look(target);
      expect(rest.plate, `${name} · ${label}: no plate at rest`).toBe(NONE);
      expect(rest.inner, `${name} · ${label}: no frame at rest`).toBe('none');
      if (rest.frameWidth !== '0px') expect(rest.frame, `${name} · ${label}`).toBe(NONE);
      const before = await boxes(region);
      const over = await hovered(page, target, region);
      expect(over.look.plate, `${name} · ${label}: no plate on hover`).toBe(NONE);
      // Rescan, an icon button with no border, draws the same 1 px frame inside.
      if (rest.frameWidth === '0px')
        expect(over.look.inner, `${name} · ${label}: a frame on hover`).toBe(
          `${line} 0px 0px 0px 1px inset`,
        );
      else expect(over.look.frame, `${name} · ${label}: a frame on hover`).toBe(line);
      expect(over.boxes, `${name} · ${label}: nothing moves`).toEqual(before);
    }
    // Pressed, the explorer button keeps its plate under the pointer, without the frame.
    const explorerButton = header.locator('.explorer-toggle');
    await expect(explorerButton).toHaveClass(/active/);
    const pressedRest = await look(explorerButton);
    const pressedOver = await hovered(page, explorerButton, header);
    expect(pressedOver.look.inner, `${name}: pressed, no frame`).toBe('none');
    expect(pressedOver.look.plate, `${name}: pressed, its plate`).not.toBe(NONE);
    expect(pressedRest.plate).not.toBe(NONE);
    // Open, the menu keeps its plate under the pointer, without the frame.
    const projects = header.locator('#projects-menu-button');
    await projects.click();
    await expect(page.getByRole('menu', { name: 'Projetos' })).toBeVisible();
    const open = await look(projects);
    expect(open.plate, `${name}: an open menu has its plate`).not.toBe(NONE);
    expect(open.frame).toBe(NONE);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu', { name: 'Projetos' })).toHaveCount(0);
  }
  await close();
});

test('bars: the bottom bar has no icon-only button; under the pointer, an unavailable Edit keeps its look and an unavailable Show changes shows nothing', async ({
  page,
}) => {
  const root = compositionProject({ 'config.json': '{"a": 1}\n' });
  const { close } = await begin(page, { width: 1536, height: 960 }, { root });
  // Every button of the bottom bar has a name on the screen.
  const footerButtons = page.locator('.app-footer button');
  expect(await footerButtons.count()).toBeGreaterThan(0);
  for (const text of await footerButtons.allInnerTexts()) expect(text.trim()).not.toBe('');
  // A file the editor does not take: Edit unavailable, in the plain form, unchanged under the pointer.
  await pickFile(page, `${root}/config.json`);
  const edit = page.locator('.inspector-identity .endpoint-actions .edit-button');
  await expect(edit).toHaveAttribute('aria-disabled', 'true');
  for (const name of ['dark', 'light'] as const) {
    await theme(page, name);
    await page.mouse.move(2, 400);
    const { plain } = await reference(page);
    const rest = await look(edit);
    expect([rest.frame, rest.plate], `${name}: the plain form`).toEqual([plain.frame, plain.plate]);
    await edit.hover();
    const over = await look(edit);
    expect([over.frame, over.plate], `${name}: no hover`).toEqual([rest.frame, rest.plate]);
    expect(over.box).toEqual(rest.box);
  }
  // The editor open with nothing changed: Show changes unavailable, no frame and no plate under the pointer.
  await pickFile(page, `${root}/AGENTS.md`);
  await page.locator('.inspector-identity .endpoint-actions .edit-button').click();
  await expect(page.locator('.editor-text')).toBeVisible();
  const marks = page.locator('.inspector-identity .endpoint-actions .edit-marks');
  await expect(marks).toHaveAttribute('aria-disabled', 'true');
  for (const name of ['light', 'dark'] as const) {
    await theme(page, name);
    await marks.hover();
    const over = await look(marks);
    expect([over.frame, over.plate], `${name}: Show changes unavailable`).toEqual([NONE, NONE]);
    await page.mouse.move(2, 400);
  }
  await close();
});
