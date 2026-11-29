import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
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
        '<b>Tools</b>: path between two files, observations, changes since the baseline, filters.',
        { b: bold },
      );
    case 'status':
      return rich('<b>Status</b>: files read, targets not found, whether editing is on.', {
        b: bold,
      });
    case 'more':
      return rich('<b>More</b>: panels, theme, language, Help and this tour.', { b: bold });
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

// TEMPORARY, while the maintainer compares the two forms: `?tour=a` (outline) or `?tour=b` (dimmed
// backdrop with a cutout) picks the form and shows the tour on the first view of a project of the page
// load, seen or not, without reading or writing `aae-tour`; `?tour=start` does the same with the outline.
// Once one form is chosen, delete this, the other form (`Shade`, `.tour-shade`) and its tests together.
const comparison: { variant: 'a' | 'b'; force: boolean } = (() => {
  try {
    const value = new URLSearchParams(location.search).get('tour');
    if (value === 'a' || value === 'b') return { variant: value, force: true };
    if (value === 'start') return { variant: 'a', force: true };
  } catch {
    /* No location outside the browser (the logic tests import this module). */
  }
  return { variant: 'a', force: false };
})();
let forcePending = comparison.force;

/** On the screen: laid out, inside the window, and not under a hidden, inert or aria-hidden ancestor. */
function onScreen(element: Element) {
  if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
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

type Box = { left: number; top: number; right: number; bottom: number };
const GAP = 8;
const EDGE = 8;
/** Room between the control and the outline (and the cutout of the dimmed form). */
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
  const begin = useCallback((record: boolean) => {
    const first = STEPS.find(anchorOf);
    if (!first) return;
    // Written on the first step, not at the end: however the tour ends, it does not start again by itself.
    if (record) markTourSeen();
    returnFocus.current = document.activeElement;
    setRun((value) => value + 1);
    setStep(first);
  }, []);
  /** Quick tour, in More. */
  const start = useCallback(() => begin(true), [begin]);
  const end = useCallback((restore: boolean) => {
    setStep(null);
    const target = returnFocus.current;
    returnFocus.current = null;
    if (restore && target instanceof HTMLElement && target.isConnected && target !== document.body)
      target.focus();
  }, []);
  useEffect(() => {
    if (step !== null || !viewShown || !idle) return;
    if (comparison.force ? !forcePending : tourSeen()) return;
    // 250 ms of the conditions in a row: they cover the Add folder dialog giving the focus back as it
    // closes and the explorer coming in. Dialogs the window does not keep in its state (the editing
    // ones) and the control of the Map step are checked when the time is up; if one fails, it waits again.
    let timer = 0;
    const wait = () => {
      timer = window.setTimeout(() => {
        if (document.querySelector('[aria-modal="true"]') || !anchorOf('view-mode')) return wait();
        const forced = forcePending;
        forcePending = false;
        begin(!forced);
      }, 250);
    };
    wait();
    return () => window.clearTimeout(timer);
  }, [step, viewShown, idle, begin]);
  useEffect(() => {
    if (!viewShown) end(false);
  }, [viewShown, end]);
  return { step, run, start, end, setStep };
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

/** The dimmed form: four rectangles around the cutout and a clear one over it, all taking the clicks. */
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
  const { step, run, end, setStep } = tour;
  const { t, rich } = useI18n();
  const variant = comparison.variant;
  const card = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const [geometry, setGeometry] = useState<Geometry | null>(null);
  // The card takes the focus when it opens and after each of its buttons; a step that changes because
  // its control left the screen keeps the focus where the person put it.
  const grab = useRef(false);
  const measure = useCallback(() => {
    if (!step) return;
    const steps = STEPS.filter(anchorOf);
    if (!steps.includes(step)) {
      // The control left (a view minimized, a panel closed): the next step, else the previous, else the end.
      grab.current = !!card.current?.contains(document.activeElement);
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
    // The outline grows 3 px around the control and stays 1 px inside the window (the bottom bar
    // touches its edges).
    const hole = {
      left: Math.max(1, Math.round(rect.left - PAD)),
      top: Math.max(1, Math.round(rect.top - PAD)),
      right: Math.min(innerWidth - 1, Math.round(rect.right + PAD)),
      bottom: Math.min(innerHeight - 1, Math.round(rect.bottom + PAD)),
    };
    const next = { step, steps, left: place.left, top: place.top, hole };
    setGeometry((previous) => (sameGeometry(previous, next) ? previous : next));
  }, [step, setStep, end]);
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
  const modal = variant === 'b';
  useEffect(() => {
    if (!step || !modal) return;
    // The dimmed form is modal: Esc from anywhere ends it and Tab stays in the card, as in a dialog. A
    // dialog opened over it (Ctrl+O) takes the keys.
    const key = (event: KeyboardEvent) => {
      if (document.querySelector('.modal-shade')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        end(true);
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
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [step, modal, end]);
  if (!step) return null;
  const steps = placed ? geometry.steps : STEPS.filter((id) => id === step || anchorOf(id));
  const position = steps.indexOf(step);
  const last = position === steps.length - 1;
  const go = (offset: number) => {
    grab.current = true;
    setStep(steps[position + offset]);
  };
  const keys = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    // Only with the focus in the card: elsewhere Esc belongs to the window (a menu, a drag) and the tour stays.
    event.preventDefault();
    event.stopPropagation();
    end(true);
  };
  return (
    <>
      {placed && modal && <Shade hole={geometry.hole} />}
      {placed && !modal && (
        <div className="tour-ring" aria-hidden="true" style={boxStyle(geometry.hole)} />
      )}
      <div
        key={`${run}-${step}`}
        ref={card}
        className="tour-card"
        data-step={step}
        role="dialog"
        aria-modal={modal}
        aria-label={t('Quick tour')}
        aria-describedby="tour-text tour-count"
        // A click on the text keeps the focus in the card, where Esc ends the tour.
        tabIndex={-1}
        style={
          placed
            ? { left: geometry.left, top: geometry.top }
            : { left: 0, top: 0, visibility: 'hidden' }
        }
        onKeyDown={keys}
      >
        <p id="tour-text">{stepText(step, rich)}</p>
        <div className="tour-row">
          <span id="tour-count" className="tour-count">
            {t('{step} of {total}', { step: position + 1, total: steps.length })}
          </span>
          {!last && (
            <button className="tour-skip" onClick={() => end(true)}>
              {t('Skip')}
            </button>
          )}
          {position > 0 && <button onClick={() => go(-1)}>{t('Previous')}</button>}
          <button ref={primary} className="primary" onClick={() => (last ? end(true) : go(1))}>
            {last ? t('Done') : t('Next')}
          </button>
        </div>
      </div>
    </>
  );
}
