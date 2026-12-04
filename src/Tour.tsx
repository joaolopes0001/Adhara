import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useI18n } from './i18n';
import type { Translator } from './i18n';

/**
 * The first-run tour: one card at a time next to a control of the two bars, found by its `data-tour`.
 * The order is the window's: the top bar from left to right, the bottom bar, then More, which holds
 * the tour itself. A step whose control is not on the screen is skipped.
 */
const STEPS = ['explorer', 'view-mode', 'tools', 'status', 'more'] as const;
export type TourStep = (typeof STEPS)[number];

const bold = (chunks: ReactNode) => <b>{chunks}</b>;
// One literal phrase per step, so that `npm run i18n:check` sees each of them.
function stepText(step: TourStep, rich: Translator['rich']) {
  switch (step) {
    case 'explorer':
      return rich('<b>Explorer</b>: shows or hides the tree of folders and files.', { b: bold });
    case 'view-mode':
      return rich(
        '<b>Structure</b> lists folders and files; <b>Map</b> draws the references between them.',
        { b: bold },
      );
    case 'tools':
      return rich(
        '<b>Trace</b>: a path between two files. <b>Audit</b>: the observations. <b>Changes</b>: since the saved scan. <b>Filters</b>: files on the map.',
        { b: bold },
      );
    case 'status':
      return rich(
        '<b>Summary</b>: what the scan read (<b>Scan</b>), what each harness loads (<b>Loaded</b>) and the <b>References</b>.',
        { b: bold },
      );
    case 'more':
      return rich('<b>More</b>: panels, theme, language, <b>Quick tour</b> and <b>Help</b>.', {
        b: bold,
      });
  }
}

const STORAGE_KEY = 'aae-tour';
/** Any stored value counts as seen; so does storage that cannot be read, or the tour would come back on every opening. */
function tourSeen() {
  try {
    return localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return true;
  }
}
function markTourSeen() {
  try {
    localStorage.setItem(STORAGE_KEY, 'seen');
  } catch {
    /* Optional browser persistence. */
  }
}

/** Marks what the tour made inert: the rest of the window, which is still on the screen. */
const INERT = 'data-tour-inert';
/**
 * On the screen: laid out, inside the window, and not under a hidden, inert (but by the tour) or
 * aria-hidden ancestor.
 */
function onScreen(element: Element) {
  if (element.closest(`[hidden], [inert]:not([${INERT}]), [aria-hidden="true"]`)) return false;
  const box = element.getBoundingClientRect();
  return (
    box.width > 0 &&
    box.height > 0 &&
    box.right > 0 &&
    box.bottom > 0 &&
    box.left < innerWidth &&
    box.top < innerHeight
  );
}
/** The first control of the step on the screen, in document order (with two views, the first header). */
function anchorOf(step: TourStep) {
  return [...document.querySelectorAll(`[data-tour="${step}"]`)].find(onScreen) ?? null;
}

/** The menus and the Summary box: drawn above the backdrop, they would take its clicks. */
const POPUPS = '.dock-menu, .summary-popover, .root-menu[open], .pane-arrange[open]';
/** A field where keys type: a space pressed there would press a button of the card. */
function typesKeys(element: Element | null) {
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return true;
  if (element instanceof HTMLInputElement)
    return ![
      'button',
      'checkbox',
      'color',
      'file',
      'image',
      'radio',
      'range',
      'reset',
      'submit',
    ].includes(element.type);
  return element instanceof HTMLElement && element.isContentEditable;
}
const FOCUSABLE =
  ':is(a[href], button, input, select, textarea, summary, [tabindex]):not([tabindex="-1"], :disabled)';
/** Where the focus was; when that was nowhere or is gone, the view, else the explorer button. */
function giveFocusBack(target: Element | null) {
  if (target instanceof HTMLElement && target !== document.body && target.isConnected) {
    target.focus();
    if (document.activeElement === target) return;
  }
  const view = [...document.querySelectorAll<HTMLElement>(`.main-pane ${FOCUSABLE}`)].find(
    onScreen,
  );
  (view ?? document.querySelector<HTMLElement>('[data-tour="explorer"]'))?.focus();
}

type Box = { left: number; top: number; right: number; bottom: number };
const GAP = 8;
const EDGE = 8;
/** Room between the control and the edge of the cutout. */
const PAD = 3;

/**
 * Where the card goes, next to its control and never over it: on the side with more room (below a
 * control of the top bar, above one of the bottom bar), 8 px away, left edges aligned (right edges for a
 * control in the right half), and at least 8 px from the left and right edges of the window.
 */
export function placeCard(
  anchor: Box,
  card: { width: number; height: number },
  view: { width: number; height: number },
) {
  const side = view.height - anchor.bottom >= anchor.top ? 'below' : 'above';
  const top = side === 'below' ? anchor.bottom + GAP : anchor.top - GAP - card.height;
  const right = (anchor.left + anchor.right) / 2 > view.width / 2;
  const left = Math.max(
    EDGE,
    Math.min(right ? anchor.right - card.width : anchor.left, view.width - card.width - EDGE),
  );
  return { left: Math.round(left), top: Math.round(top), side };
}

/**
 * The tour's state in the window. `viewShown`: a project's view is in the centre (the tour ends when it
 * leaves); `idle`: no dialog and no scan, the conditions of the start on the first view.
 */
export function useTour(viewShown: boolean, idle: boolean) {
  const [step, setStep] = useState<TourStep | null>(null);
  // The run: each start mounts a new card, also when Quick tour restarts an open tour on its first step.
  const [run, setRun] = useState(0);
  const returnFocus = useRef<Element | null>(null);
  // The step the person moved to: when its control leaves, the card goes to another one, and comes back
  // with the control.
  const chosen = useRef<TourStep | null>(null);
  const restore = useRef(false);
  // A key or a press in the view before the automatic start: the person is at work, and the start is given
  // up until the page loads again, without the key, so that it comes on a later first view.
  const working = useRef(false);
  // The automatic start already happened in this page: a tour left without Skip, Done or Esc (Home, a
  // window closed) comes back only on a later load.
  const started = useRef(false);
  const begin = useCallback((automatic: boolean) => {
    const first = STEPS.find(anchorOf);
    if (!first) return;
    if (automatic) started.current = true;
    returnFocus.current = document.activeElement;
    restore.current = false;
    chosen.current = first;
    setRun((value) => value + 1);
    setStep(first);
  }, []);
  /** Quick tour, in More. */
  const start = useCallback(() => begin(false), [begin]);
  const choose = useCallback((next: TourStep) => {
    chosen.current = next;
    setStep(next);
  }, []);
  /** `closed`: Skip, Done or Esc, the only ends that keep the tour from starting again by itself. */
  const end = useCallback((giveBack: boolean, closed = false) => {
    if (closed) markTourSeen();
    restore.current = giveBack;
    setStep(null);
  }, []);
  // After the window stops being inert (a layout effect of the card, cleaned up before this one runs).
  useLayoutEffect(() => {
    if (step !== null) return;
    const target = returnFocus.current;
    returnFocus.current = null;
    if (restore.current) giveFocusBack(target);
    restore.current = false;
  }, [step]);
  useEffect(() => {
    if (step !== null || !viewShown || working.current || started.current || tourSeen()) return;
    // The first half second is the end of the gesture that opened the view (the second click of a double
    // click on Home).
    const since = performance.now();
    const work = (event: Event) => {
      if (!event.isTrusted || performance.now() - since <= 500) return;
      working.current = true;
      // Given up: nothing listens any more.
      stop();
    };
    const stop = () => {
      window.removeEventListener('keydown', work, true);
      window.removeEventListener('pointerdown', work, true);
    };
    window.addEventListener('keydown', work, true);
    window.addEventListener('pointerdown', work, true);
    return stop;
  }, [step, viewShown]);
  useEffect(() => {
    if (step !== null || !viewShown || !idle) return;
    if (started.current || tourSeen()) return;
    // 250 ms of the conditions in a row: they cover the Add folder dialog giving the focus back as it
    // closes and the explorer coming in. What the window does not keep in its state (the editing dialogs,
    // the menus, the editor, the focus in a field) and the control of the Map step are checked when the
    // time is up; if one fails, it waits again.
    let timer = 0;
    const wait = () => {
      timer = window.setTimeout(() => {
        if (working.current || started.current) return;
        if (
          document.querySelector(`[aria-modal="true"], ${POPUPS}, .file-editor`) ||
          typesKeys(document.activeElement) ||
          !anchorOf('view-mode')
        )
          return wait();
        begin(true);
      }, 250);
    };
    wait();
    return () => window.clearTimeout(timer);
  }, [step, viewShown, idle, begin]);
  useEffect(() => {
    if (!viewShown) end(false);
  }, [viewShown, end]);
  return { step, run, start, end, setStep, choose, chosen };
}

type Geometry = { step: TourStep; steps: TourStep[]; left: number; top: number; hole: Box };
const sameGeometry = (a: Geometry | null, b: Geometry) =>
  !!a &&
  a.step === b.step &&
  a.left === b.left &&
  a.top === b.top &&
  a.steps.join() === b.steps.join() &&
  a.hole.left === b.hole.left &&
  a.hole.top === b.hole.top &&
  a.hole.right === b.hole.right &&
  a.hole.bottom === b.hole.bottom;

const boxStyle = ({ left, top, right, bottom }: Box): CSSProperties => ({
  left,
  top,
  width: Math.max(0, right - left),
  height: Math.max(0, bottom - top),
});

/** The backdrop: four dimmed rectangles around the cutout and a clear one over it, all taking the clicks. */
function Shade({ hole }: { hole: Box }) {
  const width = innerWidth;
  const height = innerHeight;
  const parts: Box[] = [
    { left: 0, top: 0, right: width, bottom: hole.top },
    { left: 0, top: hole.bottom, right: width, bottom: height },
    { left: 0, top: hole.top, right: hole.left, bottom: hole.bottom },
    { left: hole.right, top: hole.top, right: width, bottom: hole.bottom },
  ];
  // A press keeps the focus in the card, as on the shade of a dialog.
  const keep = (event: { preventDefault: () => void }) => event.preventDefault();
  return (
    <>
      {parts.map((part, index) => (
        <div
          key={index}
          className="tour-shade"
          aria-hidden="true"
          style={boxStyle(part)}
          onMouseDown={keep}
        />
      ))}
      <div
        className="tour-shade tour-cutout"
        aria-hidden="true"
        style={boxStyle(hole)}
        onMouseDown={keep}
      />
    </>
  );
}

export function Tour({ tour }: { tour: ReturnType<typeof useTour> }) {
  const { step, run, end, setStep, choose, chosen } = tour;
  const { t, rich } = useI18n();
  const card = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const [geometry, setGeometry] = useState<Geometry | null>(null);
  // The card takes the focus when it opens and after each of its buttons; a step that changes because
  // its control left the screen keeps the focus where the person put it.
  const grab = useRef(false);
  const measure = useCallback(() => {
    if (!step) return;
    const steps = STEPS.filter(anchorOf);
    const back = chosen.current !== step && chosen.current && steps.includes(chosen.current);
    // Kept until the card is placed: a second change before that finds the focus on the body.
    if (back || !steps.includes(step))
      grab.current ||= !!card.current?.contains(document.activeElement);
    if (back) {
      setStep(chosen.current);
      return;
    }
    if (!steps.includes(step)) {
      // The control left (a view minimized, a panel closed): the next step, else the previous, else the end.
      const after = STEPS.slice(STEPS.indexOf(step) + 1).find((id) => steps.includes(id));
      const before = STEPS.slice(0, STEPS.indexOf(step))
        .reverse()
        .find((id) => steps.includes(id));
      const next = after ?? before;
      if (next) setStep(next);
      else end(grab.current);
      return;
    }
    const box = card.current;
    const anchor = anchorOf(step);
    if (!box || !anchor) return;
    const rect = anchor.getBoundingClientRect();
    const place = placeCard(
      rect,
      { width: box.offsetWidth, height: box.offsetHeight },
      { width: innerWidth, height: innerHeight },
    );
    // The cutout grows 3 px around the control and stays 1 px inside the window (the bottom bar
    // touches its edges).
    const hole = {
      left: Math.max(1, Math.round(rect.left - PAD)),
      top: Math.max(1, Math.round(rect.top - PAD)),
      right: Math.min(innerWidth - 1, Math.round(rect.right + PAD)),
      bottom: Math.min(innerHeight - 1, Math.round(rect.bottom + PAD)),
    };
    const next = { step, steps, left: place.left, top: place.top, hole };
    setGeometry((previous) => (sameGeometry(previous, next) ? previous : next));
  }, [step, setStep, end, chosen]);
  // After every render of the window (selection, views, panels, language, theme), before the paint.
  useLayoutEffect(measure);
  useEffect(() => {
    if (!step) return;
    // What moves a control without a render of the window: the window's size, a bar's item changing
    // width, a panel sliding, a view minimized inside the grid.
    const sized = new ResizeObserver(measure);
    const observe = () => {
      sized.disconnect();
      for (const element of document.querySelectorAll(
        '.app-header > *, .app-footer > *, [data-tour]',
      ))
        sized.observe(element);
      if (card.current) sized.observe(card.current);
    };
    observe();
    const changed = new MutationObserver(() => {
      observe();
      measure();
    });
    const shell = document.querySelector('.app-shell');
    if (shell)
      changed.observe(shell, {
        subtree: true,
        childList: true,
        attributeFilter: ['hidden', 'inert', 'aria-hidden'],
      });
    window.addEventListener('resize', measure);
    document.addEventListener('animationend', measure, true);
    document.addEventListener('transitionend', measure, true);
    return () => {
      sized.disconnect();
      changed.disconnect();
      window.removeEventListener('resize', measure);
      document.removeEventListener('animationend', measure, true);
      document.removeEventListener('transitionend', measure, true);
    };
  }, [step, run, measure]);
  const placed = !!step && geometry?.step === step;
  useLayoutEffect(() => {
    grab.current = true;
  }, [run]);
  useLayoutEffect(() => {
    if (!placed || !grab.current) return;
    grab.current = false;
    primary.current?.focus();
  }, [placed, step, run]);
  const active = !!step;
  useLayoutEffect(() => {
    if (!active) return;
    const shell = document.querySelector('.app-shell');
    if (!shell) return;
    const root = document.documentElement;
    root.setAttribute('data-tour-on', '');
    // The rest of the window is inert: no focus (Ctrl+K cannot take it behind the card), no click, out of
    // the accessibility tree. A dialog opened over the card (Ctrl+O), with the part of the window that
    // holds it, is not.
    const made = new Set<Element>();
    const free = (child: Element) => {
      made.delete(child);
      child.removeAttribute('inert');
      child.removeAttribute(INERT);
    };
    const apply = () => {
      for (const child of shell.children) {
        if (
          child.matches('.tour-card, .tour-shade, .modal-shade') ||
          child.querySelector('.modal-shade')
        ) {
          if (made.has(child)) free(child);
        } else if (!child.hasAttribute('inert')) {
          child.setAttribute('inert', '');
          child.setAttribute(INERT, '');
          made.add(child);
        }
      }
    };
    apply();
    const changed = new MutationObserver(apply);
    changed.observe(shell, { childList: true, subtree: true });
    return () => {
      changed.disconnect();
      made.forEach(free);
      root.removeAttribute('data-tour-on');
    };
  }, [active]);
  useEffect(() => {
    if (!step) return;
    // Modal, as a dialog: Esc ends it wherever the focus is, before any handler of the window can stop it,
    // and goes no further; Tab stays in the card. A dialog opened over it (Ctrl+O) takes the keys.
    const key = (event: KeyboardEvent) => {
      if (document.querySelector('.modal-shade')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        end(true, true);
      } else if (event.key === 'Tab') {
        const items = [...(card.current?.querySelectorAll<HTMLElement>('button') ?? [])];
        const index = items.indexOf(document.activeElement as HTMLElement);
        const next =
          index < 0
            ? 0
            : event.shiftKey
              ? (index - 1 + items.length) % items.length
              : (index + 1) % items.length;
        event.preventDefault();
        items[next]?.focus();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [step, end]);
  if (!step) return null;
  const steps = placed ? geometry.steps : STEPS.filter((id) => id === step || anchorOf(id));
  const position = steps.indexOf(step);
  const last = position === steps.length - 1;
  const go = (offset: number) => {
    grab.current = true;
    choose(steps[position + offset]);
  };
  return (
    <>
      {placed && <Shade hole={geometry.hole} />}
      <div
        key={`${run}-${step}`}
        ref={card}
        className="tour-card"
        data-step={step}
        role="dialog"
        aria-modal="true"
        aria-label={t('Quick tour')}
        aria-describedby="tour-text tour-count"
        // A click on the text keeps the focus in the card.
        tabIndex={-1}
        style={
          placed
            ? { left: geometry.left, top: geometry.top }
            : { left: 0, top: 0, visibility: 'hidden' }
        }
      >
        <p id="tour-text">{stepText(step, rich)}</p>
        <div className="tour-row">
          <span id="tour-count" className="tour-count">
            {t('{step} of {total}', { step: position + 1, total: steps.length })}
          </span>
          {!last && (
            <button className="tour-skip" onClick={() => end(true, true)}>
              {t('Skip')}
            </button>
          )}
          {position > 0 && <button onClick={() => go(-1)}>{t('Previous')}</button>}
          <button
            ref={primary}
            className="primary"
            onClick={() => (last ? end(true, true) : go(1))}
          >
            {last ? t('Done') : t('Next')}
          </button>
        </div>
      </div>
    </>
  );
}
