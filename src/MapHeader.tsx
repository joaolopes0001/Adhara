import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { ReactNode } from 'react';
import { Crosshair, Layers, Maximize, Minus, MoreHorizontal, Plus, SwatchBook } from 'lucide-react';
import { useI18n } from './i18n';
import { MenuButton } from './MenuButton';
import type { MenuAction } from './MenuButton';

/** The zoom of a map, written by the map and read by its header: only the header renders again. */
export type ZoomStore = {
  value: number;
  set: (value: number) => void;
  subscribe: (listener: () => void) => () => void;
};
export function zoomStore(): ZoomStore {
  const listeners = new Set<() => void>();
  const store: ZoomStore = {
    value: 1,
    set(value) {
      if (value === store.value) return;
      store.value = value;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return store;
}

/**
 * What gives way when the line has no room, first to last: what the map of a file left for the inspector
 * and "Focus selection" leave whole for the "…" menu at the end of the line; then the name of the state
 * shrinks to NAME_EM (as the top bar shrinks the name of the project before the item shown); then "Fit"
 * leaves too, and the name ends where there is room. What the map of a folder did not draw gives way
 * last, and stays on the line: it ends where there is room. The legend and the zoom stay. A text cut ends
 * in an ellipsis and is whole in its tooltip.
 */
const LEAVING = ['count', 'focus', 'name', 'fit'] as const;
type Leaving = (typeof LEAVING)[number];
const NAME_EM = 14;
/** The least of what was not drawn that stays on the line, in em: the first number and a word. */
const UNDRAWN_EM = 5;

/**
 * The header line of a map, in the place and height of the Structure's: on the left, only what makes this
 * map other than the usual one (the trace or the filter it shows, a partial scan, what is in the inspector
 * instead); what the map of a folder does not draw, the legend, the zoom, "Fit" and "Focus selection" on
 * the right. The counts of a folder are in the Summary. Nothing of it is drawn over the map.
 */
export function MapHeader({
  label,
  note,
  count,
  countTitle,
  undrawn,
  undrawnTitle,
  drawn,
  summed = false,
  unnumbered = false,
  zoom,
  minZoom,
  maxZoom,
  onZoomIn,
  onZoomOut,
  outside,
  onFit,
  onFocus,
}: {
  /** The state the map shows when it is not the usual one (a trace, a filter); '' for none. */
  label: string;
  /** Said whole after the name (a partial reading). */
  note?: ReactNode;
  /** What the map of a file left for the inspector ('' when it drew everything), and its tooltip. */
  count: string;
  countTitle: string;
  /** What the map of a folder does not draw (cards, arrows and numbers), when it leaves out anything. */
  undrawn?: string;
  undrawnTitle?: string;
  /** A map is drawn (a folder without references between its items says so in words instead). */
  drawn: boolean;
  /** The map of a folder: the legend also says what the width of an arrow is. */
  summed?: boolean;
  /** Every arrow with more than one reference has its number drawn: an arrow without one has one. */
  unnumbered?: boolean;
  zoom: ZoomStore;
  minZoom: number;
  maxZoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  /** Part of the map lies outside the view: "Fit" takes the colour and the underline of a link. */
  outside: boolean;
  onFit: () => void;
  /** Frames the selection again: only with a file selected. */
  onFocus?: () => void;
}) {
  const { t } = useI18n();
  // The level is not on the line: it is in the tooltip of − and +.
  const level = useSyncExternalStore(zoom.subscribe, () => zoom.value);
  const percent = `${Math.round(level * 100)}%`;
  const outsideNote = useId();
  const box = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState<Leaving[]>([]);
  // The width left to what was not drawn when even the name has given way; undefined when it is whole.
  const [undrawnRoom, setUndrawnRoom] = useState<number>();
  // Widths as if everything were on the line: the slots that left stay measurable, out of view.
  const fit = useCallback(() => {
    const head = box.current;
    if (!head) return;
    const style = getComputedStyle(head);
    const gap = parseFloat(style.columnGap) || 0;
    const room = head.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const width = (element: Element | null | undefined) =>
      element ? element.getBoundingClientRect().width : 0;
    // A part of the name with a margin (the partial reading note) takes its margin too.
    const outer = (element: Element) => {
      const own = getComputedStyle(element);
      return (
        width(element) + (parseFloat(own.marginLeft) || 0) + (parseFloat(own.marginRight) || 0)
      );
    };
    const slot = (key: string) => head.querySelector(`[data-key="${key}"]`);
    const label = head.querySelector<HTMLElement>('.map-head-label');
    const labelGap = label ? parseFloat(getComputedStyle(label).columnGap) || 0 : 0;
    const em = parseFloat(style.fontSize) || 11;
    // The name whole, or shrunk to NAME_EM once the counts, the selection and the level have left.
    const name = (shrunk: boolean) =>
      label
        ? [...label.children].reduce(
            (sum, child, index) =>
              sum +
              (index ? labelGap : 0) +
              (child.classList.contains('map-head-text')
                ? Math.min((child as HTMLElement).scrollWidth, shrunk ? NAME_EM * em : Infinity)
                : outer(child)),
            0,
          )
        : 0;
    // What was not drawn, at its whole width also while it is cut.
    const whole = (element: Element | null) =>
      element ? Math.max(width(element), element.scrollWidth) : 0;
    const caption = head.querySelector<HTMLElement>('.canvas-caption');
    const captionGap = caption ? parseFloat(getComputedStyle(caption).columnGap) || 0 : 0;
    const out: Leaving[] = [];
    const rest = () =>
      (out.includes('count') || !slot('count') ? 0 : captionGap + width(slot('count'))) +
      (slot('undrawn') ? gap + whole(slot('undrawn')) : 0) +
      ['legend', 'zoom', 'fit', 'focus']
        .filter((key) => slot(key) && !out.includes(key as Leaving))
        .reduce((sum, key) => sum + gap + width(slot(key)), 0) +
      (out.some((key) => key !== 'name') ? gap + width(slot('more')) : 0);
    const used = () => name(out.includes('name')) + rest();
    for (const key of LEAVING) {
      if (used() <= room + 0.5) break;
      if (key === 'name' || slot(key)) out.push(key);
    }
    // With everything else gone and the name at its least (its parts other than the text), what was not
    // drawn ends where there is room.
    const least = label
      ? [...label.children].reduce(
          (sum, child, index) =>
            sum +
            (index ? labelGap : 0) +
            (child.classList.contains('map-head-text') ? 0 : outer(child)),
          0,
        )
      : 0;
    const over = least + rest() - room;
    const notice = slot('undrawn');
    const cut =
      notice && over > 0.5
        ? Math.max(UNDRAWN_EM * em, Math.floor(whole(notice) - over))
        : undefined;
    setUndrawnRoom(cut);
    // The name is not a slot: it only gives way, and the menu does not list it.
    const left = out.filter((key) => key !== 'name');
    const next = [...left].sort().join('\0');
    setHidden((previous) => ([...previous].sort().join('\0') === next ? previous : left));
  }, []);
  useLayoutEffect(fit);
  useEffect(() => {
    const head = box.current;
    if (!head) return;
    const observer = new ResizeObserver(() => fit());
    observer.observe(head);
    let live = true;
    document.fonts?.ready.then(() => live && fit());
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [fit]);
  // The legend closes like the menus: Esc (the focus back on it) or a click anywhere else.
  const legend = useRef<HTMLDetailsElement>(null);
  const [legendOpen, setLegendOpen] = useState(false);
  useEffect(() => {
    if (!legendOpen) return;
    const details = legend.current;
    const away = (event: PointerEvent) => {
      if (details && !details.contains(event.target as Node)) details.open = false;
    };
    // In the capture phase: this Esc only closes the legend, not what the map behind it answers.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !details) return;
      event.preventDefault();
      event.stopPropagation();
      details.open = false;
      details.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', escape, true);
    };
  }, [legendOpen]);
  // Opened to the left of its button, the legend of a narrow view would pass the edge of the view: it moves
  // right, and wraps its lines when the view is narrower than it; in a low view, it scrolls.
  useLayoutEffect(() => {
    const box = legend.current?.querySelector<HTMLElement>(':scope > div');
    const head = legend.current?.closest<HTMLElement>('.map-head');
    if (!legendOpen || !box || !head) return;
    box.style.right = '';
    box.style.maxWidth = '';
    box.style.whiteSpace = '';
    box.style.maxHeight = '';
    box.style.overflowY = '';
    const bounds = head.getBoundingClientRect();
    const room = bounds.width - 16;
    if (box.offsetWidth > room) {
      box.style.maxWidth = `${room}px`;
      box.style.whiteSpace = 'normal';
    }
    const over = bounds.left + 8 - box.getBoundingClientRect().left;
    if (over > 0) box.style.right = `${-over}px`;
    const pane = legend.current?.closest<HTMLElement>('.scope-pane');
    if (pane) {
      const height = pane.getBoundingClientRect().bottom - 8 - box.getBoundingClientRect().top;
      if (box.offsetHeight > height) {
        box.style.maxHeight = `${Math.max(height, 80)}px`;
        box.style.overflowY = 'auto';
      }
    }
  }, [legendOpen]);
  const away = (key: Leaving) => hidden.includes(key);
  const slot = (key: Leaving) =>
    away(key) ? { 'data-key': key, 'data-hidden': '', 'aria-hidden': true } : { 'data-key': key };
  const fitName = t('Fit the map');
  const outsideText = t('Part of the map out of view');
  const outsideTitle = t('Part of the map out of view. Fit shows the whole map, smaller.');
  // Facts are read in the menu, not run.
  const fact = () => {};
  const menu: MenuAction[] = [
    ...(away('count')
      ? [
          {
            label: count,
            info: true,
            title: [count, countTitle].filter(Boolean).join('\n'),
            onSelect: fact,
          },
        ]
      : []),
    ...(away('focus') && onFocus
      ? [{ label: t('Focus selection'), icon: Crosshair, onSelect: onFocus }]
      : []),
    ...(away('fit')
      ? [
          {
            label: outside ? t('Part of the map out of view · Fit') : fitName,
            title: outside ? outsideTitle : undefined,
            icon: Maximize,
            onSelect: onFit,
          },
        ]
      : []),
  ];
  return (
    <div className="map-head" ref={box}>
      <div className="canvas-caption">
        {(label || note) && (
          <span className="map-head-label" title={label || undefined}>
            {label && <Layers size={13} aria-hidden="true" />}
            {label && <span className="map-head-text">{label}</span>}
            {note}
          </span>
        )}
        {count && (
          <span className="map-head-count" title={countTitle} {...slot('count')}>
            {count}
          </span>
        )}
      </div>
      {undrawn && (
        <span
          className="map-head-undrawn"
          title={[undrawn, undrawnTitle].filter(Boolean).join('\n')}
          data-key="undrawn"
          style={undrawnRoom ? { maxWidth: undrawnRoom } : undefined}
        >
          {undrawn}
        </span>
      )}
      {drawn && (
        <>
          <details
            className="canvas-legend"
            data-key="legend"
            ref={legend}
            onToggle={(event) => setLegendOpen(event.currentTarget.open)}
          >
            <summary aria-label={t('Map legend')} title={t('Map legend')}>
              <SwatchBook size={12} aria-hidden="true" />
              <span className="canvas-legend-label">{t('Legend')}</span>
            </summary>
            <div>
              <span>
                <i className="green" /> {t('Instructions')}
              </span>
              <span>
                <i className="legend-memory" /> {t('Memory')}
              </span>
              <span>
                <i className="purple" /> {t('Skill')}
              </span>
              <span>
                <i className="legend-agent" /> {t('Agent')}
              </span>
              <span
                title={t('Manifest: {files}', {
                  files: 'agent-architecture.json, .mcp.json, plugin.json, manifest.json',
                })}
              >
                <i className="legend-manifest" /> {t('Manifest')}
              </span>
              <span>→ {t('Reference direction')}</span>
              <span>↙ {t('Files that reference it')}</span>
              <span>↗ {t('Files it references')}</span>
              {summed && <small>{t('Thicker arrow: more references')}</small>}
              {summed && unnumbered && <small>{t('Arrow without a number: 1 reference')}</small>}
              {summed && <small>{t('“inside” on a card: references between its own files')}</small>}
              <a href="https://reactflow.dev" target="_blank" rel="noopener noreferrer">
                React Flow
              </a>
            </div>
          </details>
          <span className="map-zoom" role="group" aria-label={t('Zoom of the map')} data-key="zoom">
            <button
              className="map-tool"
              aria-label={t('Zoom out of the map')}
              title={t('Zoom out of the map · {percent}', { percent })}
              disabled={level <= minZoom}
              onClick={onZoomOut}
            >
              <Minus size={12} aria-hidden="true" />
            </button>
            <button
              className="map-tool"
              aria-label={t('Zoom in on the map')}
              title={t('Zoom in on the map · {percent}', { percent })}
              disabled={level >= maxZoom}
              onClick={onZoomIn}
            >
              <Plus size={12} aria-hidden="true" />
            </button>
          </span>
          <button
            className={`map-tool map-fit${outside ? ' canvas-offscreen' : ''}`}
            aria-label={fitName}
            aria-describedby={outside ? outsideNote : undefined}
            title={outside ? outsideTitle : fitName}
            onClick={onFit}
            {...slot('fit')}
          >
            <Maximize size={12} aria-hidden="true" />
            <span>{t('Fit')}</span>
          </button>
          {onFocus && (
            <button className="map-tool focus-selection" onClick={onFocus} {...slot('focus')}>
              <Crosshair size={12} aria-hidden="true" />
              <span>{t('Focus selection')}</span>
            </button>
          )}
        </>
      )}
      <span className="map-more" data-key="more" data-hidden={!menu.length || undefined}>
        <MenuButton
          id={`map-more${outsideNote.replace(/:/g, '')}`}
          label={t('More map controls')}
          title={t('Controls and counts of the map that have no room on this line')}
          icon={MoreHorizontal}
          hideLabel
          active={outside && away('fit')}
          actions={menu}
        />
      </span>
      {outside && (
        <span id={outsideNote} className="visually-hidden">
          {outsideText}
        </span>
      )}
    </div>
  );
}
