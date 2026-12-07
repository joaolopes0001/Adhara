// The pieces of the map of a folder drawn by Canvas. The numbers come from src/folderMap.ts.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { BaseEdge, EdgeLabelRenderer, Handle, Position } from '@xyflow/react';
import type { Edge, EdgeProps, Node, NodeProps } from '@xyflow/react';
import { FileSymlink, FileText, Folder, X } from 'lucide-react';
import type { ExternalRoot, FileNode, Relation } from './types';
import { externalLabel } from './context';
import { relations as relationKinds } from './types';
import type {
  FolderArrow,
  FolderItem,
  InboundGroup,
  InboundKind,
  OutsideGroup,
  OutsideKind,
  Route,
} from './folderMap';
import { ARROW_HEAD, OUTSIDE_TARGETS_SHOWN } from './folderMap';
import { useI18n } from './i18n';
import { joinList } from './observations';
import type { Translator } from './i18n';
import './folder-map.css';

type T = Translator['t'];
type Plural = Translator['plural'];

/**
 * Whether the maps of folders show the items without arrows ("All") or hide them ("Linked"): one choice
 * for every folder, kept between sessions.
 */
const LOOSE_KEY = 'aae-map-items';
const looseListeners = new Set<() => void>();
/** The choice made on this page, which holds also where the storage refuses it. */
let looseChoice: boolean | null = null;
export function looseShown() {
  if (looseChoice !== null) return looseChoice;
  try {
    return localStorage.getItem(LOOSE_KEY) !== 'linked';
  } catch {
    return true;
  }
}
function showLoose(shown: boolean) {
  looseChoice = shown;
  try {
    if (shown) localStorage.removeItem(LOOSE_KEY);
    else localStorage.setItem(LOOSE_KEY, 'linked');
  } catch {
    /* Storage is optional. */
  }
  looseListeners.forEach((listener) => listener());
}
const subscribeLoose = (listener: () => void) => {
  looseListeners.add(listener);
  return () => looseListeners.delete(listener);
};
export function useLooseShown(): [boolean, (shown: boolean) => void] {
  return [useSyncExternalStore(subscribeLoose, looseShown), showLoose];
}

/** The class of a special file, the words of the Structure; a plain file has none. */
function classWord(t: T, kind: string) {
  return kind === 'entry'
    ? t('Instructions')
    : kind === 'memory'
      ? t('Memory')
      : kind === 'skill'
        ? t('Skill')
        : kind === 'agent'
          ? t('Agent')
          : kind === 'manifest'
            ? t('Manifest')
            : '';
}

/**
 * Why a file has no references of its own in this reading, or '' when its text was read: the words of the
 * Structure's class column and of the Summary.
 */
function readingWord(t: T, node: FileNode) {
  if (node.kind === 'symlink') return t('not followed');
  if (node.analysis === 'parsed') return '';
  if (node.analysis === 'partial') return t('partly read');
  if (node.skippedBy === 'unreadable') return t('read failure');
  if (node.analysis === 'skipped' || node.skippedBy) return t('not read');
  return t('other type');
}

/** "N references from files of A to files of B", by what each end is. */
export function arrowSentence(plural: Plural, count: number, source: FileNode, target: FileNode) {
  const params = { source: source.name, target: target.name };
  const from = source.kind === 'directory',
    to = target.kind === 'directory';
  return from && to
    ? plural(
        count,
        '{count} written reference from files of {source} to files of {target}',
        '{count} written references from files of {source} to files of {target}',
        params,
      )
    : from
      ? plural(
          count,
          '{count} written reference from files of {source} to {target}',
          '{count} written references from files of {source} to {target}',
          params,
        )
      : to
        ? plural(
            count,
            '{count} written reference from {source} to files of {target}',
            '{count} written references from {source} to files of {target}',
            params,
          )
        : plural(
            count,
            '{count} written reference from {source} to {target}',
            '{count} written references from {source} to {target}',
            params,
          );
}

/** What each group of the box "outside this folder" is. */
export function outsideWord(t: T, kind: OutsideKind, projects: string[] = [], base?: ExternalRoot) {
  switch (kind) {
    case 'listed':
      return base ? externalLabel(base) : t('Outside open projects', { context: 'map' });
    case 'self':
      return t('This folder (.)');
    case 'project':
      return t('Elsewhere in this project');
    case 'other-project':
      return projects.length === 1
        ? t('Another open project: {project}', { project: projects[0] })
        : t('Other open projects');
    case 'outside':
      return t('Outside open projects', { context: 'map' });
    case 'unread':
      return t('In unread folder');
    case 'missing':
      return t('Missing');
    case 'declared':
      return t('Declared outside the package');
    case 'unverified':
      return t('Unverified');
  }
}

/** What each group of the box "from outside this folder" is: where the files that write them are. */
export function inboundWord(t: T, kind: InboundKind, projects: string[] = []) {
  return kind === 'self' ? t('To this folder (.)') : outsideWord(t, kind, projects);
}

/**
 * The second line of a card: its class or file count, internal references and states, then ↙ and ↗, the
 * Structure's numbers. `between` false (a map without arrows between the items): no ↙ and ↗.
 */
export function ItemCard({
  item,
  badge,
  between = true,
  marked = false,
}: {
  item: FolderItem;
  badge?: ReactNode;
  between?: boolean;
  /** The file selected in the view: marked as a selected card is. */
  marked?: boolean;
}) {
  const { t, plural, formatNumber } = useI18n();
  const node = item.node;
  const facts: string[] = [];
  if (item.folder) {
    if (node.listing === 'unread')
      facts.push(
        plural(
          node.omitted ?? 0,
          'not read · {count} item on disk',
          'not read · {count} items on disk',
        ),
      );
    else if (node.listing === 'partial')
      facts.push(
        plural(
          node.omitted ?? 0,
          'partly read · {count} item left out',
          'partly read · {count} items left out',
        ),
      );
    facts.push(plural(item.files, '{count} file', '{count} files'));
  } else {
    const word = classWord(t, node.kind);
    if (word) facts.push(word);
    const state = readingWord(t, node);
    if (state) facts.push(state);
  }
  if (item.internal)
    facts.push(
      item.folder || item.selfReferences < item.internal
        ? plural(item.internal, '{count} inside', '{count} inside')
        : plural(item.internal, '{count} to itself', '{count} to itself'),
    );
  if (item.ownEntries.length) facts.push(t('own instructions'));
  // A file whose text was not read points to what is not known: "–", as in the Structure.
  const reading = item.folder ? '' : readingWord(t, node);
  const reads = !reading || node.analysis === 'partial';
  // The words of the Structure's columns, for the same numbers.
  const sums = item.folder
    ? `${plural(item.referencedBy, 'referenced by {count} file outside the folder', 'referenced by {count} files outside the folder')} · ${plural(item.pointsTo, 'references {count} file outside the folder', 'references {count} files outside the folder')}`
    : `${plural(item.referencedBy, 'referenced by {count} file', 'referenced by {count} files')} · ${reads ? plural(item.pointsTo, 'points to {count} file', 'points to {count} files') : t('points to: {state}', { state: reading })}`;
  // The names of its own instructions, as the tree and the Structure say them in their tooltip.
  const own = item.ownEntries.length
    ? `\n${t('Folder with its own instructions: {names}', { names: joinList(item.ownEntries) })}`
    : '';
  return (
    <div
      className={`file-tile item-tile ${node.kind} ${node.status}${marked ? ' focused' : ''}`}
      title={`${node.path}\n${facts.join(' · ')}${own}${between ? `\n${sums}` : ''}`}
    >
      <Handle type="source" id="out" position={Position.Right} />
      <Handle type="target" id="in" position={Position.Left} />
      <div className="tile-name">
        {item.folder ? (
          <Folder size={16} />
        ) : node.kind === 'symlink' ? (
          <FileSymlink size={16} />
        ) : (
          <FileText size={16} />
        )}
        <strong title={node.path}>{node.name}</strong>
        {badge && <span className="tile-kind">{badge}</span>}
      </div>
      <div className="tile-foot">
        <span className="item-facts">{facts.join(' · ')}</span>
        {between && (
          <span title={sums} aria-label={sums}>
            ↙ {formatNumber(item.referencedBy)} <i /> ↗{' '}
            {reads ? formatNumber(item.pointsTo) : '–'}
          </span>
        )}
      </div>
    </div>
  );
}

export type LaneData = { text: string };
/** The sentence over the cards of a folder without arrows between its items. */
export function LaneTitle({ data }: NodeProps<Node<LaneData>>) {
  return <span className="folder-lane">{data.text}</span>;
}

export type OutsideData = {
  groups: OutsideGroup[];
  names: Map<string, string>;
  open: (group: OutsideGroup) => void;
};
export function OutsideBox({ data }: NodeProps<Node<OutsideData>>) {
  return <OutsideCard {...data} />;
}
/** The references that leave the folder, by what they reach: a card of the map, without arrows to it. */
export function OutsideCard(data: OutsideData) {
  const { t, plural, formatNumber } = useI18n();
  const total = data.groups.reduce((sum, group) => sum + group.relations.length, 0);
  return (
    <section className="file-tile outside-box" aria-label={t('This folder points to')}>
      <div className="tile-name">
        <strong>{t('This folder points to')}</strong>
        <span className="outside-total">{formatNumber(total)}</span>
      </div>
      {data.groups.map((group) => {
        const sources = group.sources.map((id) => data.names.get(id) ?? id);
        const label = outsideWord(t, group.kind, group.projects, group.base);
        return (
          <button
            key={`${group.kind}:${group.base?.path ?? ''}`}
            className="outside-group nodrag"
            data-kind={group.kind}
            title={`${label}: ${plural(group.relations.length, '{count} reference', '{count} references')}\n${group.targets.map((target) => target.label).join('\n')}`}
            onClick={() => data.open(group)}
          >
            <span className="outside-kind">
              {label} · {formatNumber(group.relations.length)}
            </span>
            {group.targets.slice(0, OUTSIDE_TARGETS_SHOWN).map((target) => (
              <span key={target.id} className="tile-path path-tail" title={target.id}>
                <bdi>{target.label}</bdi>
              </span>
            ))}
            {group.targets.length > OUTSIDE_TARGETS_SHOWN && (
              <span className="outside-more">
                {plural(
                  group.targets.length - OUTSIDE_TARGETS_SHOWN,
                  '+{count} other destination',
                  '+{count} other destinations',
                )}
              </span>
            )}
            <span className="outside-from">
              {sources.length > 2
                ? t('from {first}, {second} and {count} more', {
                    first: sources[0],
                    second: sources[1],
                    count: sources.length - 2,
                  })
                : t('from {names}', { names: sources.join(', ') })}
            </span>
          </button>
        );
      })}
    </section>
  );
}

export type InboundData = {
  groups: InboundGroup[];
  names: Map<string, string>;
  open: (group: InboundGroup) => void;
};
export function InboundBox({ data }: NodeProps<Node<InboundData>>) {
  return <InboundCard {...data} />;
}
/**
 * The references written in files outside the folder that reach it, by where those files are: a card
 * of the map, without arrows from it (the mirror of the box outside, with the rows it has).
 */
export function InboundCard(data: InboundData) {
  const { t, plural, formatNumber } = useI18n();
  const total = data.groups.reduce((sum, group) => sum + group.relations.length, 0);
  return (
    <section className="file-tile outside-box inbound-box" aria-label={t('Point to this folder')}>
      <div className="tile-name">
        <strong>{t('Point to this folder')}</strong>
        <span className="outside-total">{formatNumber(total)}</span>
      </div>
      {data.groups.map((group) => {
        const targets = group.targets.map((id) => data.names.get(id) ?? id);
        const label = inboundWord(t, group.kind, group.projects);
        return (
          <button
            key={group.kind}
            className="inbound-group nodrag"
            data-kind={group.kind}
            title={`${label}: ${plural(group.relations.length, '{count} reference', '{count} references')}\n${group.sources.map((source) => source.label).join('\n')}`}
            onClick={() => data.open(group)}
          >
            <span className="outside-kind">
              {label} · {formatNumber(group.relations.length)}
            </span>
            {group.sources.slice(0, OUTSIDE_TARGETS_SHOWN).map((source) => (
              <span key={source.id} className="tile-path path-tail" title={source.id}>
                <bdi>{source.label}</bdi>
              </span>
            ))}
            {group.sources.length > OUTSIDE_TARGETS_SHOWN && (
              <span className="outside-more">
                {plural(
                  group.sources.length - OUTSIDE_TARGETS_SHOWN,
                  '+{count} other source',
                  '+{count} other sources',
                )}
              </span>
            )}
            {targets.length > 0 && (
              <span className="outside-from">
                {targets.length > 2
                  ? t('to {first}, {second} and {count} more', {
                      first: targets[0],
                      second: targets[1],
                      count: targets.length - 2,
                    })
                  : t('to {names}', { names: targets.join(', ') })}
              </span>
            )}
          </button>
        );
      })}
    </section>
  );
}

export type SummedData = {
  route: Route;
  source: FileNode;
  target: FileNode;
  open: (arrow: FolderArrow) => void;
  /** With a card or an arrow in focus: this arrow is one of them (`lit`) or not (`faded`). */
  state: '' | 'lit' | 'faded';
  /** The head of the arrow: `url(#…)` of the marker of this map. */
  head: string;
};
/** An arrow of the folder map: the route and the place of its number are computed beforehand. */
export function SummedEdge(props: EdgeProps<Edge<SummedData>>) {
  const { plural, formatNumber } = useI18n();
  if (!props.data) return null;
  const { route, source, target, open, state, head } = props.data;
  const count = route.arrow.relations.length;
  const sentence = arrowSentence(plural, count, source, target);
  const box = route.label;
  return (
    <>
      <g
        className="folder-arrow"
        data-source={route.arrow.source}
        data-target={route.arrow.target}
        data-shape={route.shape}
        data-count={count}
        data-waits={route.waits ? '' : undefined}
      >
        <title>{sentence}</title>
        <BaseEdge
          id={props.id}
          path={route.d}
          markerEnd={head}
          style={props.style}
          interactionWidth={10}
        />
      </g>
      {box && (
        <EdgeLabelRenderer>
          <button
            className={`relation-bundle folder-arrow-count nodrag nopan ${state}${box.quiet ? ' quiet' : ''}`}
            data-arrow={`${route.arrow.source}>${route.arrow.target}`}
            style={{
              width: box.width,
              height: box.height,
              transform: `translate(-50%, -50%) translate(${box.x}px,${box.y}px)`,
            }}
            title={sentence}
            aria-label={sentence}
            onClick={(event) => {
              event.stopPropagation();
              open(route.arrow);
            }}
          >
            {formatNumber(count)}
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

/** The head of the arrows of a folder map: one size for every width of line, in the colour of the lines. */
export function ArrowHead({ id }: { id: string }) {
  const half = ARROW_HEAD / 2;
  return (
    <svg className="folder-arrow-head" aria-hidden="true" width="0" height="0">
      <defs>
        <marker
          id={id}
          viewBox={`0 ${-half} ${ARROW_HEAD} ${ARROW_HEAD}`}
          markerWidth={ARROW_HEAD}
          markerHeight={ARROW_HEAD}
          refX={1}
          refY={0}
          orient="auto"
          markerUnits="userSpaceOnUse"
        >
          <path d={`M 0,${-half} L ${ARROW_HEAD},0 L 0,${half} Z`} />
        </marker>
      </defs>
    </svg>
  );
}

/** A node without content: the room the lanes take outside the columns, for the framing of the map. */
export function LaneRoom() {
  return <span className="folder-lane-room" aria-hidden="true" />;
}

/** The line between the drawing and the block of the items without arrows. */
export function LooseRule() {
  return <span className="folder-loose-rule" aria-hidden="true" />;
}

/**
 * The references listed by the evidence picker of the folder map: an arrow or a group of the box. `from` and
 * `to` as the screen writes them; `fromPath` and `toPath`, the absolute paths of the tooltip, when there are.
 */
export type FolderEvidence = {
  title: string;
  from: string;
  to: string;
  fromPath?: string;
  toPath?: string;
  relations: Relation[];
};
const PAGE = 50;
/** The references of an arrow (or of a group outside), each with file, line and excerpt, page by page. */
export function FolderEvidenceList({
  evidence,
  place,
  onEdge,
  onClose,
}: {
  evidence: FolderEvidence;
  /** A file as the map writes it: relative to its project (`writtenPath`). */
  place: (path: string) => string;
  onEdge: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [shown, setShown] = useState(PAGE);
  const left = evidence.relations.length - shown;
  // What had the focus when the list opened (the number of the arrow, clicked or by Enter): closing the
  // list, by Esc or by its ×, gives the focus back to it, or to the number of the same arrow if the map
  // drew it again.
  const opener = useRef<{ element: HTMLElement | null; arrow: string | null }>({
    element: null,
    arrow: null,
  });
  useEffect(() => {
    const element = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    opener.current = { element, arrow: element?.dataset.arrow ?? null };
  }, []);
  const close = useCallback(() => {
    const { element, arrow } = opener.current;
    onClose();
    requestAnimationFrame(() => {
      const target = element?.isConnected
        ? element
        : arrow
          ? document.querySelector<HTMLElement>(`[data-arrow="${CSS.escape(arrow)}"]`)
          : null;
      target?.focus();
    });
  }, [onClose]);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      // A dialog over the map answers its own Esc.
      if (event.key !== 'Escape' || document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      close();
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [close]);
  return (
    <section className="canvas-evidence-picker" aria-label={t('References of the arrow')}>
      <header>
        <strong>{evidence.title}</strong>
        <button aria-label={t('Close the references of the arrow')} onClick={close}>
          <X size={15} />
        </button>
      </header>
      <p title={evidence.fromPath ?? evidence.from}>{evidence.from}</p>
      <p title={evidence.toPath ?? evidence.to}>→ {evidence.to}</p>
      <div>
        {evidence.relations.slice(0, shown).map((edge) => {
          const excerpt = edge.evidence;
          return (
            <button key={edge.id} onClick={() => onEdge(edge.id)}>
              <strong>
                {t('{file} · line {line}', {
                  file: place(edge.origin),
                  line: String(edge.line),
                })}
              </strong>
              <small>{relationKinds[edge.kind] || edge.kind}</small>
              {/* From its first character, cut only at its end; the whole excerpt in the tooltip. */}
              <span className="evidence-excerpt" title={excerpt}>
                {excerpt}
              </span>
            </button>
          );
        })}
        {left > 0 && (
          <button className="load-more" onClick={() => setShown((value) => value + PAGE)}>
            {t('Show {count} more · {left} left', { count: Math.min(PAGE, left), left })}
          </button>
        )}
      </div>
    </section>
  );
}
