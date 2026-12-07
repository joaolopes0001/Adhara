import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { Crosshair, Maximize, Minus, Plus, SwatchBook } from 'lucide-react';
import { useI18n } from './i18n';

/** The zoom of a map, written by the map and read by its controls: only the controls render again. */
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
 * The height, in px, of the band at the top of a map that holds its corners (the top of the band, the
 * 24 px of its buttons and a gap). The framing keeps it free of cards; a card dragged there passes under
 * the corners.
 */
export const CORNER_ROOM = 32;

/** A fact of the map in its top left corner: what it leaves out. */
export type MapNote = { key: string; text: ReactNode; title?: string };

/** The items a folder map shows: all of them, or only those with arrows (`all` and `linked` count them). */
export type MapItems = {
  all: number;
  linked: number;
  shown: boolean;
  onShow: (shown: boolean) => void;
};

/**
 * The corners of a map, over its top band: on the left, only what makes this map less than the files
 * (what it leaves out); on the right, "All | Linked" in a folder map with items without arrows, the
 * legend, − and + (the zoom in their tooltips), "Fit" and, with a file selected, "Focus selection". The
 * counts of a folder are in the Summary.
 */
export function MapCorners({
  notes,
  drawn,
  items,
  summed = false,
  unnumbered = false,
  hiddenArrows = false,
  hiddenNumbers = false,
  zoom,
  minZoom,
  maxZoom,
  onZoomIn,
  onZoomOut,
  onFit,
  onFocus,
}: {
  notes: MapNote[];
  /** A map is drawn (a folder without references between its items says so in words instead). */
  drawn: boolean;
  items?: MapItems;
  /** The map of a folder: the legend also says what the width of an arrow is. */
  summed?: boolean;
  /** Every arrow with more than one reference has its number drawn: an arrow without one has one. */
  unnumbered?: boolean;
  /** Arrows, and numbers of arrows, drawn only with the pointer or the focus on one of their cards. */
  hiddenArrows?: boolean;
  hiddenNumbers?: boolean;
  zoom: ZoomStore;
  minZoom: number;
  maxZoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
  /** Frames the selection again: only with a file selected. */
  onFocus?: () => void;
}) {
  const { t, formatNumber } = useI18n();
  const level = useSyncExternalStore(zoom.subscribe, () => zoom.value);
  const percent = `${Math.round(level * 100)}%`;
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
  // Opened under its button, at the right edge of the map, the legend of a narrow map wraps its lines;
  // in a low map, it scrolls.
  useLayoutEffect(() => {
    const box = legend.current?.querySelector<HTMLElement>(':scope > div');
    const area = legend.current?.closest<HTMLElement>('.map-area');
    if (!legendOpen || !box || !area) return;
    box.style.maxWidth = '';
    box.style.whiteSpace = '';
    box.style.maxHeight = '';
    box.style.overflowY = '';
    const bounds = area.getBoundingClientRect();
    const room = bounds.width - 16;
    if (box.offsetWidth > room) {
      box.style.maxWidth = `${room}px`;
      box.style.whiteSpace = 'normal';
    }
    const height = bounds.bottom - 8 - box.getBoundingClientRect().top;
    if (box.offsetHeight > height) {
      box.style.maxHeight = `${Math.max(height, 80)}px`;
      box.style.overflowY = 'auto';
    }
  }, [legendOpen]);
  const fit = t('Fit the map');
  const focus = t('Focus selection');
  const all = `${t('All', { context: 'items' })} · ${formatNumber(items?.all ?? 0)}`;
  const linked = `${t('Linked', { context: 'items' })} · ${formatNumber(items?.linked ?? 0)}`;
  return (
    <div className="map-corners">
      {notes.length > 0 && (
        <p className="map-notes">
          {notes.map((note) => (
            <span key={note.key} title={note.title}>
              {note.text}
            </span>
          ))}
        </p>
      )}
      {drawn && (
        <div className="map-controls" role="group" aria-label={t('Map controls')}>
          {items && (
            <span className="map-items" role="group" aria-label={t('Items on the map')}>
              <button
                aria-label={all}
                aria-pressed={items.shown}
                onClick={() => items.onShow(true)}
              >
                {all}
              </button>
              <button
                aria-label={linked}
                aria-pressed={!items.shown}
                onClick={() => items.onShow(false)}
              >
                {linked}
              </button>
            </span>
          )}
          <details
            className="canvas-legend"
            ref={legend}
            onToggle={(event) => setLegendOpen(event.currentTarget.open)}
            // Esc on its own button closes it also before the document listens for it.
            onKeyDown={(event) => {
              const details = event.currentTarget;
              if (event.key !== 'Escape' || !details.open) return;
              event.preventDefault();
              event.stopPropagation();
              details.open = false;
              details.querySelector('summary')?.focus();
            }}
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
              {hiddenArrows && (
                <small>
                  {t('Some arrows only appear with the pointer or the focus on a card')}
                </small>
              )}
              {hiddenNumbers && (
                <small>
                  {t('Some numbers only appear with the pointer or the focus on a card')}
                </small>
              )}
            </div>
          </details>
          <span className="map-zoom">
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
            <button className="map-tool map-fit" aria-label={fit} title={fit} onClick={onFit}>
              <Maximize size={12} aria-hidden="true" />
            </button>
            {onFocus && (
              <button
                className="map-tool focus-selection"
                aria-label={focus}
                title={focus}
                onClick={onFocus}
              >
                <Crosshair size={12} aria-hidden="true" />
              </button>
            )}
          </span>
        </div>
      )}
    </div>
  );
}
