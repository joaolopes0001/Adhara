import { Fragment, useEffect, useId, useRef, useState } from 'react';
import type { CSSProperties, FocusEvent, KeyboardEvent, ReactNode, RefObject } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useI18n } from './i18n';
import type { Translator } from './i18n';
import { settledDestinations } from './expected';
import { inboundWord, outsideWord } from './FolderMap';
import { issueInfo, nodeIndex, projectOf } from './observations';
import type { PartialCause } from './partialReading';
import { within } from './scopeNavigation';
import {
  everyProject,
  folderFacts,
  hookFacts,
  hookGroups,
  inventoryCut,
  loadedGroups,
  ownInstructions,
  placeOf,
  referenceFacts,
  scanFacts,
  selectable,
} from './summary';
import type { HookFact } from './summary';
import type { Harness, Model, Relation } from './types';
import { analyzedExtensions, relations } from './types';
import './summary.css';

export type SummaryTab = 'scan' | 'loaded' | 'references';
const TABS: SummaryTab[] = ['scan', 'loaded', 'references'];
/** Rows of a list that opens (the files of a rule, the references that leave a folder) shown at first and per "Show more". */
const PAGE = 30;
/** The rows of what a harness loads on demand, in this order (the rules of the tables, `server/harness.py`). */
const DEMAND_ORDER = [
  'skills',
  'agents',
  'commands',
  'path-rules',
  'output-styles',
  'nested-memory',
  'nested-instructions',
];
/** Extensions of the files of other types named in their row; the rest is counted. */
const EXTENSIONS_SHOWN = 6;

/** A size as the Summary writes it: bytes, then KB and MB with one decimal (1,024 bytes each). */
export function sizeText(bytes: number, t: Translator['t']) {
  if (bytes < 1024) return t('{size} B', { size: bytes });
  if (bytes < 1024 * 1024) return t('{size} KB', { size: Math.round(bytes / 102.4) / 10 });
  return t('{size} MB', { size: Math.round(bytes / 104857.6) / 10 });
}

/** The title of the Summary: which project its numbers are of. */
export function summaryTitle(model: Model, project: string, t: Translator['t']) {
  const root = model.roots.find((item) => item.path === project);
  return root ? t('Summary · {project}', { project: root.name }) : t('Summary · all projects');
}

type Row = {
  key: string;
  name: ReactNode;
  detail?: ReactNode;
  /** The full detail in the tooltip, when it is not the detail itself (a text detail is its own tooltip). */
  detailTitle?: string;
  number?: ReactNode;
  /** The number (or the word in its place) is a warning or a problem: only it takes the colour. */
  tone?: 'warning' | 'problem';
  /** The name opens something: the Audit, a file, the evidence. */
  onSelect?: () => void;
  title?: string;
  /** The row opens a list under it. */
  expanded?: boolean;
  onToggle?: () => void;
  /** A row of a list that opened. */
  nested?: boolean;
};

function Line({ row }: { row: Row }) {
  const toggle = row.onToggle && (
    <button
      className="summary-name summary-toggle"
      aria-expanded={row.expanded}
      title={row.title}
      onClick={row.onToggle}
    >
      {row.expanded ? (
        <ChevronDown size={13} aria-hidden="true" />
      ) : (
        <ChevronRight size={13} aria-hidden="true" />
      )}
      <span>{row.name}</span>
    </button>
  );
  return (
    <li className={`summary-row${row.nested ? ' is-nested' : ''}`} data-row={row.key}>
      {toggle ??
        (row.onSelect ? (
          <button className="summary-name summary-link" title={row.title} onClick={row.onSelect}>
            {row.name}
          </button>
        ) : (
          <span className="summary-name" title={row.title}>
            {row.name}
          </span>
        ))}
      <span
        className="summary-detail"
        title={row.detailTitle ?? (typeof row.detail === 'string' ? row.detail : undefined)}
      >
        {row.detail}
      </span>
      <span className={`summary-number${row.tone ? ` tone-${row.tone}` : ''}`}>{row.number}</span>
    </li>
  );
}

function Block({
  id,
  title,
  detail,
  number,
  tone,
  numberTitle,
  rows,
}: {
  id: string;
  /** Without a title: rows apart from the block above, under a line. */
  title?: ReactNode;
  detail?: ReactNode;
  number?: ReactNode;
  tone?: 'warning';
  numberTitle?: string;
  rows: Row[];
}) {
  // The same kind of block repeats with every project: the heading's id is the block's own.
  const heading = useId();
  return (
    <section
      className="summary-block"
      aria-labelledby={title ? heading : undefined}
      data-block={id}
    >
      {title && (
        <h3 className="summary-heading">
          <span id={heading}>{title}</span>
          <span className="summary-detail">{detail}</span>
          <span
            className={`summary-number${tone ? ` tone-${tone}` : ''}`}
            title={numberTitle}
            data-number=""
          >
            {number}
          </span>
        </h3>
      )}
      {rows.length > 0 && (
        <ul>
          {rows.map((row) => (
            <Line key={row.key} row={row} />
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The Summary: one place for the numbers of the scan, in three tabs of lists with columns. **Scan**: what was
 * listed and read, in parts that add up to the files listed. **Loaded**: what each harness loads from the
 * project's files, always (with the size) and on demand, and the hooks with a script. **References**: the
 * references written in the project, then those of the folder of the active view, as its map sums them.
 * Numbers that are observations open the Audit; files open in the inspector.
 */
export function SummaryContent({
  model,
  project,
  setProject,
  folder,
  tab,
  setTab,
  onSelect,
  onEdge,
  onLimits,
  onUnresolved,
  focusTab = false,
  onFocused,
}: {
  model: Model;
  /** An opened root, or `everyProject`. */
  project: string;
  setProject: (value: string) => void;
  /** The folder of the active view ('' on Home); its block shows only when it is of `project`. */
  folder: string;
  tab: SummaryTab;
  setTab: (value: SummaryTab) => void;
  onSelect: (id: string) => void;
  onEdge: (id: string) => void;
  onLimits: (cause: PartialCause) => void;
  onUnresolved: () => void;
  /** Puts the focus on the chosen tab (when the Summary was opened by its button); `onFocused` says it did. */
  focusTab?: boolean;
  onFocused?: () => void;
}) {
  const { t, plural, formatNumber, formatDate } = useI18n();
  const tabs = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<Record<string, number>>({});
  // The row that takes the focus once it is drawn: the first of the page that "Show more" brought.
  const [focusRow, setFocusRow] = useState('');
  useEffect(() => {
    if (!focusRow) return;
    const row = panel.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(focusRow)}"]`);
    const target = row?.querySelector<HTMLElement>('button') ?? row;
    if (target && !target.matches('button')) target.tabIndex = -1;
    target?.focus();
    setFocusRow('');
  }, [focusRow, open]);
  const several = model.roots.length > 1;
  const only = model.roots.find((root) => root.path === project);
  const chosen = only?.path ?? everyProject;
  useEffect(() => {
    if (!focusTab) return;
    tabs.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    onFocused?.();
  }, [focusTab, onFocused]);
  useEffect(() => setOpen({}), [chosen, folder, model]);
  const toggle = (key: string) =>
    setOpen((previous) => {
      const next = { ...previous };
      if (next[key]) delete next[key];
      else next[key] = PAGE;
      return next;
    });
  const more = (key: string) =>
    setOpen((previous) => ({ ...previous, [key]: (previous[key] ?? PAGE) + PAGE }));
  const nodes = nodeIndex(model);
  const place = (path: string) => placeOf(model, path, chosen);
  const fileName = (path: string) => (
    <bdi className="summary-path" title={path}>
      {place(path)}
    </bdi>
  );
  /** A harness detected at `base`, with the name of its project when every project is shown. */
  const name = (harness: Harness, base: string) => {
    const word =
      harness === 'claude-code'
        ? 'Claude Code'
        : harness === 'agents-md'
          ? t('AGENTS.md convention')
          : t('Plugin {name}', { name: base.split('/').at(-1) ?? base });
    const root = several && !only ? projectOf(model.roots, base) : undefined;
    return root ? t('{project} · {harness}', { project: root.name, harness: word }) : word;
  };
  const tabName = (value: SummaryTab) =>
    value === 'scan' ? t('Scan') : value === 'loaded' ? t('Loaded') : t('References');
  function tabKey(event: KeyboardEvent) {
    const index = TABS.indexOf(tab);
    const next =
      event.key === 'ArrowRight'
        ? TABS[(index + 1) % TABS.length]
        : event.key === 'ArrowLeft'
          ? TABS[(index - 1 + TABS.length) % TABS.length]
          : event.key === 'Home'
            ? TABS[0]
            : event.key === 'End'
              ? TABS.at(-1)
              : undefined;
    if (!next) return;
    event.preventDefault();
    setTab(next);
    requestAnimationFrame(() =>
      tabs.current?.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus(),
    );
  }
  /**
   * A list a page at a time, with "Show more": one that opened under its row, or (`first`, not nested) the
   * rows of a block, with the first page shown.
   */
  function listed<T>(
    key: string,
    items: T[],
    row: (item: T, index: number) => Row,
    first = 0,
  ): Row[] {
    const limit = open[key] ?? first;
    if (!limit) return [];
    const nested = !first;
    const rows = items.slice(0, limit).map((item, index) => ({ ...row(item, index), nested }));
    const left = items.length - limit;
    if (left > 0)
      rows.push({
        key: `${key}-more`,
        name: t('Show {count} more · {left} left', { count: Math.min(PAGE, left), left }),
        onSelect: () => {
          more(key);
          setFocusRow(row(items[limit], limit).key);
        },
        nested,
      });
    return rows;
  }

  function scan() {
    const facts = scanFacts(model, chosen);
    const at = model.delta?.current.at;
    const when = at
      ? new Date(at).toDateString() === new Date().toDateString()
        ? t('Scanned today at {time}', { time: formatDate(at, 'time') })
        : t('Scanned on {date} at {time}', {
            date: formatDate(at, 'date'),
            time: formatDate(at, 'time'),
          })
      : '';
    const editingOn = model.roots.filter((root) => model.editing[root.path]);
    const mode = only
      ? model.editing[only.path]
        ? t('editing on')
        : t('read-only')
      : !editingOn.length
        ? t('read-only')
        : editingOn.length === 1
          ? t('editing on in {project}', { project: editingOn[0].name })
          : plural(
              editingOn.length,
              'editing on in {count} project',
              'editing on in {count} projects',
            );
    const state = t('{projects} · {mode}', {
      projects: plural(model.roots.length, '{count} project open', '{count} projects open'),
      mode,
    });
    const extensions = facts.extensions.slice(0, EXTENSIONS_SHOWN).map((item) =>
      t('{extension} {count}', {
        extension: item.extension || t('no extension'),
        count: item.count,
      }),
    );
    const rest = facts.extensions.length - EXTENSIONS_SHOWN;
    if (rest > 0) extensions.push(plural(rest, '+{count} more', '+{count} more'));
    const cut = inventoryCut(model, chosen);
    // A row with zero is left out, except the files not read by a limit: its zero says the scan was whole.
    const files = (
      [
        {
          key: 'read',
          name: t('Read for references'),
          detail: analyzedExtensions.join(' '),
          number: formatNumber(facts.read),
        },
        {
          key: 'other',
          name: t('Other types'),
          detail: extensions.join(' · '),
          detailTitle: facts.extensions
            .map((item) => `${item.extension || t('no extension')} ${formatNumber(item.count)}`)
            .join('\n'),
          number: formatNumber(facts.otherTypes),
        },
        {
          key: 'limit',
          name: t('Not read', { context: 'files' }),
          detail:
            facts.limitedBy.length === 1 && facts.limitedBy[0] === 'size'
              ? t('larger than the size limit')
              : facts.limitedBy.length === 1
                ? t('beyond the text budget of the scan')
                : t('size limit or text budget'),
          number: formatNumber(facts.limited),
          tone: facts.limited ? 'warning' : undefined,
          onSelect: facts.limited ? () => onLimits('text') : undefined,
        },
        ...(facts.failed
          ? [
              {
                key: 'unreadable',
                name: t('Read failures'),
                detail: t('failed to open, list or decode'),
                number: formatNumber(facts.failed),
                tone: 'warning' as const,
                onSelect: () => onLimits('unreadable'),
              },
            ]
          : []),
      ] as Row[]
    ).filter((row) => row.key === 'limit' || row.number !== formatNumber(0));
    const others: Row[] = [
      ...(facts.partlyRead
        ? [
            {
              key: 'depth',
              name: t('Read in part'),
              detail: t('JSON beyond the depth read'),
              number: formatNumber(facts.partlyRead),
              tone: 'warning' as const,
              onSelect: () => onLimits('depth'),
            },
          ]
        : []),
      ...(facts.unlisted
        ? [
            {
              key: 'unlisted',
              name: t('Listing failures'),
              detail: t('failed to open, list or decode'),
              number: formatNumber(facts.unlisted),
              tone: 'warning' as const,
              onSelect: () => onLimits('unreadable'),
            },
          ]
        : []),
      ...(cut
        ? [
            {
              key: 'inventory',
              name: t('Items not listed'),
              detail: t('item limit of the scan'),
              number: cut.atLeast
                ? t('at least {count}', { count: cut.omitted })
                : formatNumber(cut.omitted),
              tone: 'warning' as const,
              onSelect: () => onLimits('inventory'),
            },
          ]
        : []),
      {
        key: 'symlinks',
        name: t('Symlinks'),
        detail: t('listed, not followed'),
        number: formatNumber(facts.symlinks),
      },
    ].filter((row) => row.number !== formatNumber(0));
    return (
      <>
        <p className="summary-meta">{when ? t('{when} · {mode}', { when, mode: state }) : state}</p>
        <Block
          id="files"
          title={
            only
              ? t('Files listed in {project}', { project: only.name })
              : t('Files listed in the open projects')
          }
          number={formatNumber(facts.listed)}
          rows={files}
        />
        <Block id="scan-apart" rows={others} />
      </>
    );
  }

  function loaded() {
    const ruleWord = (rule: string) => {
      switch (rule) {
        case 'memory':
          return t('memory');
        case 'local-memory':
          return t('local memory');
        case 'rules':
          return t('rule');
        case 'agents-md':
          return t('without CLAUDE.md');
        case 'instructions':
          return t('instructions');
        default:
          return rule;
      }
    };
    const demandWord = (rule: string) => {
      switch (rule) {
        case 'skills':
          return t('Skills');
        case 'agents':
          return t('Agents');
        case 'commands':
          return t('Commands');
        case 'path-rules':
          return t('Rules with paths');
        case 'nested-memory':
          return t('Nested CLAUDE.md');
        case 'nested-instructions':
          return t('Nested AGENTS.md');
        case 'output-styles':
          return t('Output styles');
        default:
          return rule;
      }
    };
    /** What names a file of a rule in its row: the skill's folder, the nested file's folder, or the file's name. */
    const short = (rule: string, path: string) => {
      const parts = path.split('/');
      if (rule === 'skills') return parts.at(-2) ?? path;
      if (rule.startsWith('nested')) return place(parts.slice(0, -1).join('/'));
      return (parts.at(-1) ?? path).replace(/\.md$/i, '');
    };
    const openFile = (id: string) => (selectable(nodes.get(id)) ? () => onSelect(id) : undefined);
    const blocks: ReactNode[] = [];
    const hookRow = (hook: HookFact, nested: boolean): Row => {
      const target = nodes.get(hook.edge.target);
      const words = hook.states.map((state) => hookWord(state.code, t)).join(' · ');
      const tone = hook.states.reduce<'warning' | 'problem' | undefined>((strongest, state) => {
        const level = issueInfo(state.issue).tone;
        return level === 'problem' || strongest === 'problem'
          ? 'problem'
          : level === 'warning'
            ? 'warning'
            : strongest;
      }, undefined);
      return {
        key: `hook-${hook.edge.id}`,
        name: hook.event
          ? hook.matcher
            ? t('{event} · {matcher}', { event: hook.event, matcher: hook.matcher })
            : hook.event
          : hook.edge.raw,
        title: t('Evidence of the hook: {file}, line {line}', {
          file: place(hook.edge.origin),
          line: String(hook.edge.line),
        }),
        onSelect: () => onEdge(hook.edge.id),
        detail: openFile(hook.edge.target) ? (
          <button className="summary-link" onClick={() => onSelect(hook.edge.target)}>
            {fileName(hook.edge.target)}
          </button>
        ) : (
          <bdi className="summary-path" title={target?.id ?? hook.edge.raw}>
            {target ? place(target.id) : hook.edge.raw}
          </bdi>
        ),
        number: words,
        tone,
        nested,
      };
    };
    // With hooks declared in more than one folder, a row per folder, with the files that declare them in its
    // tooltip, and its hooks under it. With one folder, the hooks alone.
    const hookRows = (hooks: HookFact[]): Row[] => {
      const groups = hookGroups(model, hooks);
      if (groups.length < 2) return hooks.map((hook) => hookRow(hook, false));
      return groups.flatMap((group) => [
        {
          key: `hooks-in-${group.folder}`,
          name: group.root ? t('At the root') : place(group.folder),
          title: group.files.join('\n'),
          number: formatNumber(group.hooks.length),
        },
        ...group.hooks.map((hook) => hookRow(hook, true)),
      ]);
    };
    const hooksBlock = (project: string, hooks: HookFact[]) => (
      <Block
        key={`hooks:${project}`}
        id="hooks"
        title={t('{harness} · hooks with a script', { harness: name('claude-code', project) })}
        number={formatNumber(hooks.length)}
        rows={hookRows(hooks)}
      />
    );
    // Project by project: what its root lacks, the blocks of each harness, the hooks after those of Claude
    // Code.
    for (const project of only ? [only] : model.roots) {
      const hooks = hookFacts(model, project.path);
      let hooksShown = false;
      const groups = loadedGroups(model, project.path);
      if (!groups.some((group) => group.base === project.path))
        blocks.push(nothingAtTheRoot(project.path, project.name));
      for (const group of groups) {
        const key = `${group.harness}:${group.base}`;
        const title = name(group.harness, group.base);
        if (group.always)
          blocks.push(
            <Block
              key={`${key}:always`}
              id={`${group.harness}-always`}
              title={t('{harness} · always', { harness: title })}
              detail={plural(group.always.files.length, '{count} file', '{count} files')}
              number={
                group.always.complete
                  ? sizeText(group.always.bytes, t)
                  : t('at least {size}', { size: sizeText(group.always.bytes, t) })
              }
              tone={group.always.complete ? undefined : 'warning'}
              numberTitle={
                group.always.complete
                  ? undefined
                  : t('The size of a file, or a part of the imports, is not known')
              }
              rows={group.always.files.map((file) => ({
                key: `always-${file.node}`,
                name: fileName(file.node),
                onSelect: openFile(file.node),
                title: file.node,
                detail: file.via
                  ? t('imported by {file}', { file: place(file.via) })
                  : ruleWord(file.rule ?? ''),
                number: file.bytes === null ? '' : sizeText(file.bytes, t),
              }))}
            />,
          );
        if (group.onDemand.length)
          blocks.push(
            <Block
              key={`${key}:demand`}
              id={`${group.harness}-demand`}
              title={t('{harness} · on demand', { harness: title })}
              number={formatNumber(
                group.onDemand.reduce((sum, rule) => sum + rule.files.length, 0),
              )}
              rows={[...group.onDemand]
                .sort((a, b) => DEMAND_ORDER.indexOf(a.rule) - DEMAND_ORDER.indexOf(b.rule))
                .flatMap((rule) => {
                  const list = `${key}:${rule.rule}`;
                  const names = rule.files.map((path) => short(rule.rule, path));
                  return [
                    {
                      key: `demand-${rule.rule}`,
                      name: demandWord(rule.rule),
                      detail: names.join(', '),
                      detailTitle: names.join('\n'),
                      number: formatNumber(rule.files.length),
                      expanded: !!open[list],
                      onToggle: () => toggle(list),
                    },
                    ...listed(list, rule.files, (path) => ({
                      key: `demand-${rule.rule}-${path}`,
                      name: fileName(path),
                      onSelect: () => onSelect(path),
                      title: path,
                    })),
                  ];
                })}
            />,
          );
        if (group.harness === 'claude-code' && hooks.length && !hooksShown) {
          blocks.push(hooksBlock(project.path, hooks));
          hooksShown = true;
        }
      }
      if (hooks.length && !hooksShown) blocks.push(hooksBlock(project.path, hooks));
    }
    return (
      <>
        <p className="summary-meta">
          {only
            ? t('From the files of {project}', { project: only.name })
            : t('From the files of the open projects')}
        </p>
        {blocks}
      </>
    );
  }

  /**
   * A project with no harness detected at its root (the hooks of its subfolders do not count): what the root
   * lacks and, when there are any, the folders below it with their own instructions, each a link to the folder.
   */
  function nothingAtTheRoot(project: string, projectName: string) {
    const folders = ownInstructions(model, project);
    return (
      <Fragment key={`root:${project}`}>
        <p className="summary-empty">
          {t('No CLAUDE.md, .claude folder, AGENTS.md or plugin at the root of {project}.', {
            project: projectName,
          })}
        </p>
        {folders.length > 0 && (
          <Block
            id="own-instructions"
            title={
              several && !only
                ? t('{project} · folders with their own instructions', { project: projectName })
                : t('Folders with their own instructions')
            }
            number={formatNumber(folders.length)}
            rows={listed(
              `own-instructions:${project}`,
              folders,
              ({ folder, names }) => ({
                key: `own-${folder}`,
                name: fileName(folder),
                title: folder,
                onSelect: () => onSelect(folder),
                detail: names.join(' · '),
              }),
              PAGE,
            )}
          />
        )}
      </Fragment>
    );
  }

  function references() {
    const settled = settledDestinations(model);
    const facts = referenceFacts(model, chosen, settled);
    const relationsCut = model.stats.relations;
    const syntax = facts.bySyntax
      .map((item) =>
        t('{syntax} {count}', { syntax: relations[item.kind] ?? item.kind, count: item.count }),
      )
      .join(' · ');
    const project: Row[] = [
      {
        key: 'written',
        name: t('Written references'),
        detail: syntax,
        detailTitle: syntax.split(' · ').join('\n'),
        number: formatNumber(facts.written),
      },
      {
        key: 'unresolved',
        name: t('Targets not found'),
        detail: facts.expected
          ? plural(
              facts.expected,
              'written target with no file · +{count} expected',
              'written target with no file · +{count} expected',
            )
          : t('written target with no file'),
        number: formatNumber(facts.notFound),
        title: t(
          'Opens in the Audit the references without a target found (missing, names without a file and ambiguous), with file and line.',
        ),
        onSelect: facts.notFound || facts.expected ? onUnresolved : undefined,
      },
      ...(relationsCut?.complete === false
        ? [
            {
              key: 'relations-cut',
              name: t('Relations left out'),
              detail: t('limit of {max} relations', { max: relationsCut.max }),
              number: formatNumber(relationsCut.omitted),
              tone: 'warning' as const,
              onSelect: () => onLimits('relations'),
            },
          ]
        : []),
    ].filter((row) =>
      row.key === 'unresolved' ? facts.notFound || facts.expected : row.number !== formatNumber(0),
    );
    const blocks = [
      <Block
        key="project"
        id="project-references"
        title={
          only ? t('In the project {project}', { project: only.name }) : t('In the open projects')
        }
        rows={project}
      />,
    ];
    // The folder of the view, when it is of the project shown.
    const folderNode = folder ? nodes.get(folder) : undefined;
    if (
      folderNode?.kind === 'directory' &&
      (!only || projectOf(model.roots, folder)?.path === only.path)
    ) {
      const { sums, folders, files, symlinks } = folderFacts(model, folder);
      const { totals } = sums;
      const count = (place: string, relations: Relation[]) =>
        t('{place} {count}', { place, count: relations.length });
      const leaving = sums.outside.flatMap((group) => group.relations);
      const arriving = sums.inbound.flatMap((group) => group.relations);
      const reference = (edge: Relation): Row => ({
        key: `edge-${edge.id}`,
        name: fileName(edge.origin),
        title: edge.origin,
        onSelect: () => onSelect(edge.origin),
        detail: (
          <>
            {'→ '}
            {selectable(nodes.get(edge.target)) ? (
              <button className="summary-link" onClick={() => onSelect(edge.target)}>
                {fileName(edge.target)}
              </button>
            ) : (
              <bdi className="summary-path">{edge.raw}</bdi>
            )}
          </>
        ),
        number: (
          <button
            className="summary-link"
            aria-label={t('View the evidence of the reference {id}', { id: edge.id })}
            onClick={() => onEdge(edge.id)}
          >
            {t('L{line}', { line: String(edge.line) })}
          </button>
        ),
      });
      const leaveKey = `leave:${folder}`,
        arriveKey = `arrive:${folder}`;
      const leaveWords = sums.outside
        .map((group) => count(outsideWord(t, group.kind, group.projects), group.relations))
        .join(' · ');
      const arriveWords = sums.inbound
        .map((group) => count(inboundWord(t, group.kind, group.projects), group.relations))
        .join(' · ');
      // The folder by its path in the project, and the root as the root, so that its numbers are not read as
      // those of a folder inside it.
      const root = model.roots.find((item) => item.path === folder);
      // The open projects inside the folder: its map sums their references too, the project's block does not.
      const nested = model.roots.filter(
        (item) => item.path !== folder && within(item.path, folder),
      );
      const projects = nested.map((item) => item.name).join(', ');
      const title = root
        ? nested.length
          ? plural(
              nested.length,
              'In the root folder of {project}, with the project {projects}',
              'In the root folder of {project}, with the projects {projects}',
              { project: root.name, projects },
            )
          : t('In the root folder of {project}', { project: root.name })
        : nested.length
          ? plural(
              nested.length,
              'In the folder {folder}, with the project {projects}',
              'In the folder {folder}, with the projects {projects}',
              { folder: place(folder), projects },
            )
          : t('In the folder {folder}', { folder: place(folder) });
      blocks.push(
        <Block
          key="folder"
          id="folder-references"
          title={title}
          rows={[
            {
              key: 'items',
              name: t('Items'),
              detail: [
                plural(folders, '{count} folder', '{count} folders'),
                plural(files, '{count} file', '{count} files'),
                ...(symlinks ? [plural(symlinks, '{count} symlink', '{count} symlinks')] : []),
              ].join(' · '),
              number: formatNumber(sums.items.length),
            },
            { key: 'written-here', name: t('Written here'), number: formatNumber(totals.written) },
            {
              key: 'between',
              name: t('Between items'),
              number: formatNumber(totals.between),
            },
            {
              key: 'inside',
              name: t('Inside an item'),
              number: formatNumber(totals.internal),
            },
            {
              key: 'leave',
              name: t('Leave the folder'),
              detail: leaveWords,
              detailTitle: leaveWords.split(' · ').join('\n'),
              number: formatNumber(totals.outside),
              ...(leaving.length
                ? { expanded: !!open[leaveKey], onToggle: () => toggle(leaveKey) }
                : {}),
            },
            ...listed(leaveKey, leaving, reference),
            {
              key: 'arrive',
              name: t('Arrive from outside'),
              detail: arriveWords
                ? t('written in other files · {places}', { places: arriveWords })
                : t('written in other files'),
              number: formatNumber(totals.inbound),
              ...(arriving.length
                ? { expanded: !!open[arriveKey], onToggle: () => toggle(arriveKey) }
                : {}),
            },
            ...listed(arriveKey, arriving, reference),
          ]}
        />,
      );
    }
    return blocks;
  }

  return (
    <div className="summary-content">
      <div className="summary-tabs">
        <div
          className="audit-levels"
          role="tablist"
          aria-label={t('Summary tabs')}
          ref={tabs}
          onKeyDown={tabKey}
        >
          {TABS.map((value) => (
            <button
              key={value}
              id={`summary-tab-${value}`}
              role="tab"
              data-tab={value}
              aria-selected={tab === value}
              aria-controls="summary-tabpanel"
              tabIndex={tab === value ? 0 : -1}
              className={`audit-level${tab === value ? ' active' : ''}`}
              onClick={() => setTab(value)}
            >
              {tabName(value)}
            </button>
          ))}
        </div>
        {several && (
          <select
            aria-label={t('Summary project')}
            value={chosen}
            onChange={(event) => setProject(event.target.value)}
          >
            <option value={everyProject}>{t('All projects')}</option>
            {model.roots.map((root) => (
              <option key={root.path} value={root.path} title={root.path}>
                {t('Only {name}', { name: root.name })}
              </option>
            ))}
          </select>
        )}
      </div>
      <div
        ref={panel}
        id="summary-tabpanel"
        className="summary-tabpanel"
        role="tabpanel"
        aria-labelledby={`summary-tab-${tab}`}
        data-tab={tab}
      >
        {tab === 'scan' ? scan() : tab === 'loaded' ? loaded() : references()}
      </div>
    </div>
  );
}

function hookWord(code: string, t: Translator['t']) {
  switch (code) {
    case 'broken':
      return t('script not found');
    case 'hook-not-executable':
      return t('no permission to execute');
    case 'hook-local-only':
      return t('only in settings.local.json');
    case 'hook-external':
      return t('outside the project');
    default:
      return code;
  }
}

/**
 * The Summary in a box under its button of the top bar. Esc closes it, with the focus back on the button; so
 * does a press outside the box and the button, and the focus going to another control of the page. A press
 * inside (a heading, a number, the edge, the scroll bar) or a drag that selects text keeps it open. What a
 * link of it opens closes it first.
 */
export function SummaryPopover({
  anchor,
  title,
  onClose,
  children,
}: {
  anchor: RefObject<HTMLButtonElement | null>;
  title: string;
  onClose: (focus: boolean) => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  // Placed in the first render, so that the tab can take the focus as soon as the box shows.
  const [place] = useState<CSSProperties>(() => {
    const rect = anchor.current?.getBoundingClientRect();
    const footer = document.querySelector('.app-footer')?.getBoundingClientRect();
    const top = (rect?.bottom ?? 40) + 4;
    return {
      top,
      right: Math.max(4, innerWidth - (rect?.right ?? innerWidth - 8)),
      maxHeight: `${Math.max(160, Math.floor((footer?.top ?? innerHeight) - top - 8))}px`,
    };
  });
  useEffect(() => {
    const away = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !anchor.current?.contains(target)) onClose(false);
    };
    // In the capture phase and wherever the focus is: this Esc only closes the Summary.
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    };
    const resize = () => onClose(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', resize);
    };
  }, [anchor, onClose]);
  // Only the focus taken by another control closes it: a press on text inside, which no control takes,
  // leaves the focus nowhere, and the press outside is the `pointerdown` above.
  const leave = (event: FocusEvent) => {
    const next = event.relatedTarget as Node | null;
    if (next && !panel.current?.contains(next) && !anchor.current?.contains(next)) onClose(false);
  };
  return (
    <div
      ref={panel}
      id="summary-popover"
      className="summary-popover"
      role="dialog"
      aria-label={title}
      style={place}
      onBlur={leave}
    >
      <div className="summary-popover-title">
        <strong>{title}</strong>
      </div>
      {children}
    </div>
  );
}
