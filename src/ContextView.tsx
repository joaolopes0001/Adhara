import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  CSSProperties,
  FocusEvent,
  KeyboardEvent,
  MouseEvent,
  ReactNode,
  RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight } from 'lucide-react';
import { ApiError, readContext } from './api';
import {
  CONTEXT_HARNESSES,
  commandText,
  conditionTip,
  configLines,
  cutText,
  defaultHarness,
  demandText,
  enteredBytes,
  folderNotices,
  harnessName,
  memoryFolders,
  neverGroups,
  rowKind,
  rulerGeometry,
  shownContext,
  shownPath,
  sizeText,
  triggerText,
} from './context';
import type { Bar, ConfigLine, NeverGroup, Ruler } from './context';
import { useI18n } from './i18n';
import { within } from './scopeNavigation';
import { serverText } from './serverText';
import type { ContextEntry, ContextHarness, Model, SessionContext } from './types';
import './context.css';

type Section = 'start' | 'description' | 'demand' | 'config' | 'never';
const SECTIONS: Section[] = ['start', 'description', 'demand', 'config', 'never'];
type Reading =
  | { state: 'loading'; previous?: SessionContext }
  | { state: 'error'; message: string; code?: string }
  | { state: 'ready'; context: SessionContext };
type Show = (path: string) => string;

/** The harness picked last, so that going to another view and back keeps the tab. */
let chosen: ContextHarness | undefined;
/** The sections left open, kept while the app is open: going to another view and back does not reset them. */
let kept: Set<Section> = new Set(SECTIONS);

/** The narrowest the path column gets, so the sizes of short paths line up across tabs. */
const PATH_MIN = 240;
/** The id of the one tooltip of the view, which the element it describes names in `aria-describedby`. */
const TIP_ID = 'context-tip';

/**
 * Context of a folder: what one harness loads in a session started there, as one sheet read from the top.
 * The five sections share the columns (order, path, size) and a third one that says how the file is there:
 * the ruler at the start, the kind and trigger, what a configuration file declares, why a file does not
 * enter. A row that depends on something the app does not see is lighter, with the condition in a tooltip;
 * what is not known apart from the rows marks the tab of the harness the same way. Choosing a file opens it
 * in the inspector.
 */
export default function ContextView({
  model,
  folder,
  selected,
  onSelect,
}: {
  model: Model;
  /** The opened folder: the working directory of the session. */
  folder: string;
  selected: string;
  onSelect: (id: string) => void;
}) {
  const { t, language } = useI18n();
  const tabs = model.stats.conventions?.harnesses;
  // The deepest project that holds the folder, as the server takes it.
  const root = model.roots
    .filter((item) => within(folder, item.path))
    .reduce<
      (typeof model.roots)[number] | undefined
    >((deepest, item) => (deepest && deepest.path.length >= item.path.length ? deepest : item), undefined);
  const [harness, setHarness] = useState<ContextHarness>(
    () => chosen ?? defaultHarness(tabs, root?.path ?? folder),
  );
  const [open, setOpen] = useState<Set<Section>>(() => kept);
  const [reading, setReading] = useState<Reading>({ state: 'loading' });
  useEffect(() => {
    let current = true;
    setReading((previous) => ({
      state: 'loading',
      previous: previous.state === 'ready' ? previous.context : undefined,
    }));
    readContext(harness, folder).then(
      (context) => current && setReading({ state: 'ready', context }),
      (error) =>
        current &&
        setReading({
          state: 'error',
          message: error instanceof Error ? error.message : String(error),
          code: error instanceof ApiError ? error.code : undefined,
        }),
    );
    return () => {
      current = false;
    };
  }, [harness, folder, model]);
  const context =
    reading.state === 'ready'
      ? reading.context
      : reading.state === 'loading'
        ? reading.previous
        : undefined;
  // The inspector follows the session on the screen: the cut of a file shows in its text.
  useEffect(() => shownContext.set(context ?? null), [context]);
  useEffect(() => () => shownContext.set(undefined), []);
  const ruler = useMemo(
    () => (context ? rulerGeometry(context.start, context.orderBasis, context.budget) : undefined),
    [context],
  );
  const toggle = (section: Section) =>
    setOpen((previous) => {
      const next = new Set(previous);
      if (next.has(section)) next.delete(section);
      else next.add(section);
      kept = next;
      return next;
    });
  const memory = useMemo(() => memoryFolders(model.external), [model.external]);
  const show = useCallback(
    (path: string) => (context ? shownPath(path, context.root, context.home, memory) : path),
    [context, memory],
  );
  const tip = useTip(context);
  const list = useRef<HTMLDivElement>(null);
  const fit = usePathFit(list, context);
  const tablist = useRef<HTMLDivElement>(null);
  const cut = useCutTabs(tablist, language);
  // What is not known apart from the rows makes the tab of the harness conditional.
  const sessionTip = context
    ? [
        ...new Set(
          folderNotices(context).map((notice) => serverText(notice.message, notice.messagePhrase)),
        ),
      ].join('\n')
    : '';
  return (
    <div
      className="context-view"
      onMouseMove={tip.over}
      onMouseLeave={tip.hide}
      onFocus={tip.focus}
      onBlur={tip.blur}
      onKeyDown={tip.key}
    >
      <div className="context-bar">
        <div
          ref={tablist}
          className="small-tabs context-tabs"
          role="tablist"
          aria-label={t('Harness')}
        >
          {CONTEXT_HARNESSES.map((id) => {
            const active = harness === id;
            // A name a narrow window cuts is whole in the tooltip, before what the tab is conditional on.
            const tip = [cut.includes(id) ? harnessName(id) : '', active ? sessionTip : '']
              .filter(Boolean)
              .join('\n');
            return (
              <button
                key={id}
                role="tab"
                aria-selected={active}
                className={`${active ? 'active' : ''}${active && sessionTip ? ' is-conditional' : ''}`}
                data-harness={id}
                data-tip={tip || undefined}
                onClick={() => {
                  chosen = id;
                  setHarness(id);
                }}
              >
                {/* The server's label is in English; the name comes from the interface's pack. */}
                {harnessName(id)}
              </button>
            );
          })}
        </div>
      </div>
      <div className="context-scroll" onScroll={tip.hide}>
        {reading.state === 'error' ? (
          <p className="context-state" role="alert">
            {reading.message}
          </p>
        ) : !context || !ruler ? (
          <p className="context-state" role="status">
            {t('Reading…')}
          </p>
        ) : (
          <div
            ref={list}
            className={`context-list${reading.state === 'loading' ? ' is-stale' : ''}`}
            aria-busy={reading.state === 'loading'}
            style={{ '--context-fit': `${fit}px` } as CSSProperties}
          >
            {SECTIONS.map((section) => (
              <SectionView
                key={section}
                section={section}
                context={context}
                ruler={ruler}
                shut={!open.has(section)}
                selected={selected}
                show={show}
                onToggle={() => toggle(section)}
                onSelect={onSelect}
              />
            ))}
          </div>
        )}
      </div>
      {tip.node}
    </div>
  );
}

/** One section: its title in the margin (above the rows in a narrow view), then its rows. */
function SectionView({
  section,
  context,
  ruler,
  shut,
  selected,
  show,
  onToggle,
  onSelect,
}: {
  section: Section;
  context: SessionContext;
  ruler: Ruler;
  shut: boolean;
  selected: string;
  show: Show;
  onToggle: () => void;
  onSelect: (id: string) => void;
}) {
  const { t } = useI18n();
  const titles: Record<Section, string> = {
    start: t('At the start'),
    description: t('Description only'),
    demand: t('On demand'),
    config: t('Configuration'),
    never: t('Does not enter'),
  };
  const groups = section === 'never' ? neverGroups(context.never, show, context.budget) : [];
  const entries = section === 'never' ? [] : sorted(section, context[section]);
  const empty = section === 'never' ? !groups.length : !entries.length;
  // One file alone at the start, the only row: no order, ruler nor total to tell it from others.
  const alone = section === 'start' && entries.length === 1;
  const totals = context.totals.start;
  const total =
    section === 'start' && !empty && !alone
      ? totals.complete
        ? sizeText(totals.bytes)
        : t('at least {size}', { size: sizeText(totals.bytes) })
      : '';
  const row = (entry: ContextEntry) => ({
    key: entry.id,
    entry,
    selected: !!entry.node && entry.node === selected,
    show,
    onSelect,
  });
  return (
    <section
      className={`context-section${empty ? ' is-empty' : ''}`}
      data-section={section}
      aria-label={titles[section]}
    >
      <div className="context-heading">
        {empty ? (
          <span className="context-title">{titles[section]}</span>
        ) : (
          <button className="context-title" aria-expanded={!shut} onClick={onToggle}>
            <ChevronRight className="context-chevron" size={12} aria-hidden="true" />
            {titles[section]}
          </button>
        )}
        {total && <span className="context-total">{total}</span>}
      </div>
      {!empty && (
        <div className={`context-body${shut ? ' is-shut' : ''}`}>
          <div className="context-rows">
            {section === 'start' &&
              entries.map((entry, index) => (
                <StartRow
                  {...row(entry)}
                  first={index === 0}
                  alone={alone}
                  context={context}
                  ruler={ruler}
                  key={entry.id}
                />
              ))}
            {(section === 'description' || section === 'demand') &&
              entries.map((entry) => (
                <FileRow {...row(entry)} demand={section === 'demand'} key={entry.id} />
              ))}
            {section === 'config' &&
              entries.map((entry) => <ConfigRow {...row(entry)} key={entry.id} />)}
            {section === 'never' &&
              groups.map((group) => (
                <NeverRows
                  key={group.reason}
                  group={group}
                  selected={selected}
                  show={show}
                  onSelect={onSelect}
                />
              ))}
          </div>
        </div>
      )}
    </section>
  );
}

/** The rows of a section in the order shown: the topics of the auto memory cited in the index first. */
function sorted(section: Section, entries: ContextEntry[]) {
  if (section !== 'demand') return entries;
  const rank = (entry: ContextEntry) =>
    entry.kind !== 'memory'
      ? 0
      : entry.reason === 'no-trigger'
        ? 3
        : entry.reason === 'cited-past-cut'
          ? 2
          : 1;
  return [...entries].sort((a, b) => rank(a) - rank(b));
}

type RowProps = {
  entry: ContextEntry;
  selected: boolean;
  show: Show;
  onSelect: (id: string) => void;
};

/**
 * A row that opens its file, or one that does not open (a managed file, a file of a folder above the home
 * folder). A conditional row is lighter, its condition in the tooltip, and takes the focus to show it.
 */
function Row({
  entry,
  selected,
  onSelect,
  className = '',
  children,
}: Omit<RowProps, 'show'> & { className?: string; children: ReactNode }) {
  const tip = conditionTip(entry);
  const classes = `context-row${tip ? ' is-conditional' : ''}${selected ? ' is-selected' : ''}${className ? ` ${className}` : ''}`;
  return entry.node ? (
    <button className={classes} data-tip={tip || undefined} onClick={() => onSelect(entry.node!)}>
      {children}
    </button>
  ) : (
    <div
      className={`${classes} is-inert`}
      data-tip={tip || undefined}
      tabIndex={tip ? 0 : undefined}
    >
      {children}
    </div>
  );
}

/** A path as the view shows it: the folder in the muted tone, cut first, then the file's name. */
function PathCell({
  entry,
  show,
  note,
  children,
}: {
  entry: ContextEntry;
  show: Show;
  /** The cut of the file, which goes beside its name when the third column is narrow. */
  note?: string;
  children?: ReactNode;
}) {
  const shown = show(entry.path);
  const cut = shown.lastIndexOf('/');
  return (
    // The whole path in the tooltip; a conditional row's tooltip is its condition.
    <span className="context-path" title={conditionTip(entry) ? undefined : entry.path}>
      <span className="context-dir">{shown.slice(0, cut + 1)}</span>
      <span className="context-name">{shown.slice(cut + 1)}</span>
      {children}
      {note && <span className="context-note is-loss is-narrow">{note}</span>}
    </span>
  );
}

/**
 * A row of the start: its order, path and size, its place on the ruler, and its cut in the warning tone. A
 * file alone at the start keeps its path, size and cut.
 */
function StartRow({
  entry,
  first,
  alone,
  context,
  ruler,
  ...props
}: RowProps & { first: boolean; alone: boolean; context: SessionContext; ruler: Ruler }) {
  const { t, formatNumber } = useI18n();
  const numbered = entry.order !== undefined && context.orderBasis !== 'none' && !alone;
  const note = entry.cut ? cutText(entry.cut, entry.lines) : '';
  const ceiling = context.budget?.by === 'bytes' ? context.budget.limit : null;
  return (
    <Row {...props} entry={entry} className={entry.via ? 'is-import' : ''}>
      <span className="context-number">{numbered ? formatNumber(entry.order!) : ''}</span>
      {entry.hook ? (
        // The output of a SessionStart hook: what it runs, from the settings file that declares it; a
        // conditional row's tooltip is its condition, as for a file.
        <span
          className="context-path is-command"
          title={
            conditionTip(entry)
              ? undefined
              : `${entry.hook.command || entry.hook.program}\n${entry.path}`
          }
        >
          <span className="context-event">{entry.hook.event}</span>
          <span className="context-name">{commandText(entry.hook)}</span>
        </span>
      ) : (
        <PathCell entry={entry} show={props.show} note={note} />
      )}
      <span className="context-size">
        {entry.bytes === null ? '' : sizeText(enteredBytes(entry).entered)}
      </span>
      <span className="context-third">
        {!alone && <RulerCell bar={ruler.bars.get(entry.id)} ruler={ruler} />}
        {note && <span className="context-note is-loss is-wide">{note}</span>}
        {first && !alone && ceiling !== null && (
          <span className="context-note is-ceiling">
            {t('ceiling {size}', { size: sizeText(ceiling) })}
          </span>
        )}
      </span>
    </Row>
  );
}

/** A file's place on the ruler of the start, against the same axis on every row, with the ceiling. */
function RulerCell({ bar, ruler }: { bar: Bar | undefined; ruler: Ruler }) {
  const at = (value: number) => `${value * 100}%`;
  return (
    <span className="context-ruler">
      {bar &&
        (bar.open ? (
          <i className="context-hook" style={{ left: at(bar.at), width: at(bar.size) }} />
        ) : (
          <>
            {bar.size > 0 && (
              <i className="context-seg" style={{ left: at(bar.at), width: at(bar.size) }} />
            )}
            {bar.cut > 0 && (
              <i
                className="context-cut"
                style={{ left: at(bar.at + bar.size), width: at(bar.cut) }}
              />
            )}
          </>
        ))}
      {ruler.ceiling !== null && (
        <i className="context-ceiling" style={{ left: at(ruler.ceiling) }} />
      )}
    </span>
  );
}

/**
 * A row of “Description only” (its kind) or of “On demand” (its kind and what brings it in); the kind only
 * where the path does not say it.
 */
function FileRow({ demand, ...props }: RowProps & { demand: boolean }) {
  const { entry, show } = props;
  const kind = rowKind(entry, show(entry.path));
  const what = demand ? demandText(entry, show) : '';
  // The whole text in the tooltip, where a narrow window cuts it; a conditional row's is its condition.
  const whole = conditionTip(entry) ? undefined : [kind, what].filter(Boolean).join(' · ');
  return (
    <Row {...props}>
      <span className="context-number" />
      <PathCell entry={entry} show={show} />
      <span className="context-size">{entry.bytes === null ? '' : sizeText(entry.bytes)}</span>
      <span className="context-third" title={whole}>
        <span className="context-text">
          {kind}
          {kind && what && <span className="context-dot">·</span>}
          {demand && <Trigger entry={entry} show={show} text={what} />}
        </span>
      </span>
    </Row>
  );
}

/** What brings a file in on demand, with its patterns and folder written as in a file. */
function Trigger({ entry, show, text }: { entry: ContextEntry; show: Show; text: string }) {
  const { rich } = useI18n();
  const trigger = entry.trigger;
  // A sentence of the memory or a reason replaces the trigger.
  if (!trigger || text !== triggerText(trigger, show)) return <>{text}</>;
  if (trigger.kind === 'paths' || trigger.kind === 'globs') {
    const patterns = <code>{trigger.patterns.join(', ')}</code>;
    return (
      <>
        {trigger.kind === 'paths'
          ? rich('paths: {patterns}', { patterns })
          : rich('globs: {patterns}', { patterns })}
      </>
    );
  }
  if (trigger.kind === 'folder-read')
    return <>{rich('when {folder} is read', { folder: <code>{show(trigger.folder)}</code> })}</>;
  return <>{text}</>;
}

/**
 * A row of “Configuration”: the file, and what it declares stacked beside it. The path opens the file; a
 * server that waits for something (asked for at the start, approved once the folder is trusted) takes the
 * focus for its tooltip, so the row is no button.
 */
function ConfigRow({ entry, selected, show, onSelect }: RowProps) {
  const tip = conditionTip(entry);
  const lines = configLines(entry.facts);
  const open = () => entry.node && onSelect(entry.node);
  return (
    <div
      className={`context-row is-config${tip ? ' is-conditional' : ''}${selected ? ' is-selected' : ''}${entry.node ? '' : ' is-inert'}`}
      onClick={(event) => {
        if (!(event.target as Element).closest('button')) open();
      }}
    >
      {entry.node ? (
        <button
          className="context-file"
          data-tip={tip || undefined}
          aria-label={show(entry.path)}
          onClick={open}
        >
          <span className="context-number" />
          <PathCell entry={entry} show={show} />
        </button>
      ) : (
        <span className="context-file" data-tip={tip || undefined} tabIndex={tip ? 0 : undefined}>
          <span className="context-number" />
          <PathCell entry={entry} show={show} />
        </span>
      )}
      <span className="context-size" />
      <span className="context-facts">
        {lines.length ? (
          lines.map((line, index) => <FactLine key={index} line={line} file={entry.path} />)
        ) : (
          <span className="context-fact" />
        )}
      </span>
    </div>
  );
}

/**
 * One line of what a configuration file declares. The servers of an MCP file go without the word “MCP”,
 * which its name already says.
 */
function FactLine({ line, file }: { line: ConfigLine; file: string }) {
  const { t } = useI18n();
  switch (line.kind) {
    case 'note':
      return (
        <span className="context-fact is-note" title={line.text}>
          {line.text}
        </span>
      );
    case 'key':
      return (
        <code className="context-fact" title={line.text}>
          {line.text}
        </code>
      );
    case 'hook': {
      const { hook } = line;
      const whole = [hook.event, hook.matcher, hook.command || hook.program]
        .filter(Boolean)
        .join(' · ');
      return (
        <span className="context-fact" title={whole}>
          <code>{hook.event}</code>
          {hook.matcher && (
            <>
              <span className="context-dot">·</span>
              <code>{hook.matcher}</code>
            </>
          )}
          <span className="context-dot">·</span>
          <code>{commandText(hook)}</code>
        </span>
      );
    }
    case 'mcp': {
      const words = { rejected: t('rejected'), off: t('turned off') };
      // What a server waits for: its mark is that of a conditional row, the state in its tooltip.
      const waits = {
        pending: t('asked for at the start'),
        'if-trusted': t('approved once the folder is trusted'),
      };
      return (
        <span className="context-fact">
          {!/mcp[^/]*\.json$/.test(file) && <span className="context-label">MCP</span>}
          {line.servers.map((server) =>
            server.state === 'pending' || server.state === 'if-trusted' ? (
              <code
                key={server.name}
                className="context-server is-conditional"
                data-tip={waits[server.state]}
                tabIndex={0}
              >
                {server.name}
              </code>
            ) : (
              <span key={server.name} className="context-server">
                <code>{server.name}</code>
                {server.state && <span className="context-state-word">{words[server.state]}</span>}
              </span>
            ),
          )}
        </span>
      );
    }
  }
}

/**
 * The rows of “Does not enter” that share a reason, said once beside them (with a line down the rows when
 * there are several). The files of other conventions are one line per convention, with its count when
 * it has more than one.
 */
function NeverRows({
  group,
  selected,
  show,
  onSelect,
}: {
  group: NeverGroup;
  selected: string;
  show: Show;
  onSelect: (id: string) => void;
}) {
  const count = 'conventions' in group ? group.conventions.length : group.entries.length;
  return (
    <div className={`context-group${count > 1 ? ' is-many' : ''}`}>
      {'conventions' in group
        ? group.conventions.map((convention) => (
            <div
              key={convention.name}
              className="context-row is-inert is-convention"
              title={convention.paths.map(show).join('\n')}
            >
              <span className="context-number" />
              <span className="context-path">
                <span className="context-name">{convention.name}</span>
                {convention.paths.length > 1 && (
                  <span className="context-count">· {convention.paths.length}</span>
                )}
              </span>
              <span className="context-size" />
            </div>
          ))
        : group.entries.map((entry) => (
            <Row
              key={entry.id}
              entry={entry}
              selected={!!entry.node && entry.node === selected}
              onSelect={onSelect}
            >
              <span className="context-number" />
              <PathCell entry={entry} show={show} />
              <span className="context-size" />
            </Row>
          ))}
      <span className="context-reason" style={{ gridRow: `1 / span ${count}` }}>
        <span title={group.reason}>{group.reason}</span>
      </span>
    </div>
  );
}

/**
 * The width of the path column: that of the longest path of the tab, so the size stays near the name. It is
 * measured from the rows themselves, the closed sections too, so opening one moves nothing.
 */
function usePathFit(list: RefObject<HTMLDivElement | null>, context?: SessionContext) {
  const [fit, setFit] = useState(PATH_MIN);
  useLayoutEffect(() => {
    const measure = () => {
      const element = list.current;
      if (!element) return;
      let widest = 0;
      for (const path of element.querySelectorAll<HTMLElement>('.context-path')) {
        const style = getComputedStyle(path);
        let width = parseFloat(style.paddingLeft) || 0;
        for (const part of path.children) {
          if (part.classList.contains('is-narrow')) continue;
          const own = getComputedStyle(part);
          width +=
            part.scrollWidth +
            (parseFloat(own.marginLeft) || 0) +
            (parseFloat(own.marginRight) || 0);
        }
        widest = Math.max(widest, width);
      }
      setFit(Math.max(PATH_MIN, Math.ceil(widest) + 16));
    };
    measure();
    // The mono font may come after the first measure.
    document.fonts?.addEventListener('loadingdone', measure);
    return () => document.fonts?.removeEventListener('loadingdone', measure);
  }, [list, context]);
  return fit;
}

/**
 * The one tooltip of the view: what a conditional row depends on, shown on hover and on keyboard focus,
 * under the file's name. Esc or the scroll hides it, and moving the pointer shows it again. The element it
 * describes names it in `aria-describedby` while it shows.
 */
/**
 * The tabs a narrow window cuts (only the last one gives way), measured again when the bar changes width,
 * the language changes the names or the fonts arrive.
 */
function useCutTabs(tablist: RefObject<HTMLDivElement | null>, language: string) {
  const [cut, setCut] = useState<string[]>([]);
  useLayoutEffect(() => {
    const list = tablist.current;
    if (!list) return;
    const measure = () => {
      const next = [...list.querySelectorAll<HTMLElement>('[role="tab"]')]
        .filter((tab) => tab.scrollWidth > tab.clientWidth)
        .map((tab) => tab.dataset.harness ?? '');
      setCut((previous) => (previous.join() === next.join() ? previous : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    document.fonts?.addEventListener('loadingdone', measure);
    return () => {
      observer.disconnect();
      document.fonts?.removeEventListener('loadingdone', measure);
    };
  }, [tablist, language]);
  return cut;
}

function useTip(context?: SessionContext) {
  const owner = useRef<HTMLElement | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const show = useCallback((target: EventTarget | null) => {
    const next = target instanceof Element ? target.closest<HTMLElement>('[data-tip]') : null;
    if (next === owner.current) return;
    owner.current?.removeAttribute('aria-describedby');
    owner.current = next?.dataset.tip ? next : null;
    owner.current?.setAttribute('aria-describedby', TIP_ID);
    setText(owner.current?.dataset.tip ?? '');
  }, []);
  const hide = useCallback(() => show(null), [show]);
  // A new answer replaces the rows: the one described may be gone.
  useEffect(hide, [context, hide]);
  useLayoutEffect(() => {
    const tip = box.current;
    const anchor = owner.current;
    if (!tip || !anchor || !text) return;
    const target = anchor.querySelector('.context-name') ?? anchor;
    const at = target.getBoundingClientRect();
    const size = tip.getBoundingClientRect();
    const left = Math.max(8, Math.min(at.left, window.innerWidth - size.width - 8));
    const below = at.bottom + 6;
    tip.style.left = `${left}px`;
    tip.style.top = `${below + size.height > window.innerHeight - 8 ? at.top - size.height - 6 : below}px`;
  }, [text]);
  return {
    over: (event: MouseEvent) => show(event.target),
    focus: (event: FocusEvent) => show(event.target),
    blur: (event: FocusEvent) => {
      if (event.target === owner.current) hide();
    },
    key: (event: KeyboardEvent) => {
      if (event.key === 'Escape' && owner.current) hide();
    },
    hide,
    node: text
      ? createPortal(
          <div ref={box} id={TIP_ID} role="tooltip" className="context-tip">
            {text}
          </div>,
          document.body,
        )
      : null,
  };
}
