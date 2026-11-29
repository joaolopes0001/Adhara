import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, FocusEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ChevronUp } from 'lucide-react';
import { useI18n } from './i18n';
import type { Translator } from './i18n';
import { describePartial, partialFacts, partialReading } from './partialReading';
import type { PartialCause } from './partialReading';
import type { Tone } from './observations';
import type { Model } from './types';
import { isFile, outsideInventory } from './types';
import './status.css';

/**
 * Temporary, while the maintainer compares two designs of the bottom bar: `?status=a` gives design A (the
 * trigger says only "Scan", and the summary also lists the observations), anything else design C. The
 * losing design goes in one commit: this constant and the branches that read it.
 */
export const statusDesign: 'a' | 'c' = (() => {
  try {
    return new URLSearchParams(window.location.search).get('status') === 'a' ? 'a' : 'c';
  } catch {
    return 'c';
  }
})();

/**
 * "34 of 36 files read": the texts read for references, of every file listed (`stats.files`, without folders
 * or symbolic links). Past the inventory limit the total also counts the files left out of it ("of at least"
 * when the existence index also overflowed), so the share read is never larger than it is. `short` is the
 * form of a narrow window ("34 of 36 read").
 */
export function readCount(
  model: Model,
  listed: number,
  plural: Translator['plural'],
  short = false,
) {
  const inventory = model.stats.inventory;
  const cut = inventory && !inventory.complete;
  const total = listed + (cut ? inventory.omittedFiles : 0);
  const numbers = { parsed: model.stats.parsed, total };
  if (cut && !inventory.lookupComplete)
    return short
      ? plural(
          total,
          '{parsed} of at least {total} read',
          '{parsed} of at least {total} read',
          numbers,
        )
      : plural(
          total,
          '{parsed} of at least {total} file read',
          '{parsed} of at least {total} files read',
          numbers,
        );
  return short
    ? plural(total, '{parsed} of {total} read', '{parsed} of {total} read', numbers)
    : plural(total, '{parsed} of {total} file read', '{parsed} of {total} files read', numbers);
}

type Row = {
  key: string;
  lead: string;
  /** What the number counts, in a few words. */
  base?: string;
  tone?: Tone;
  title?: string;
  onSelect?: () => void;
};

/**
 * The scan in the bottom bar: one trigger with the coverage ("26 of 26 files read", in the warning colour
 * when the scan is partial) that opens, above it, the summary of the scan: when it happened and in which
 * mode, then each number once with what it counts. The causes of a partial scan and the targets not found
 * are links to the Audit. Esc, a click outside or the focus leaving close it, like the menus of the bars.
 */
export function StatusSummary({
  model,
  busy,
  compact,
  files,
  unresolved,
  editingOn,
  observations,
  onLimits,
  onUnresolved,
}: {
  model: Model;
  busy: boolean;
  /** A narrow window: the short form of the coverage. */
  compact: boolean;
  /** Inventoried files without symbolic links (`stats.files`). */
  files: number;
  unresolved: { text: string; count: number; expected: number; title: string };
  /** Names of the open projects with editing on. */
  editingOn: string[];
  /** Design A only: the active problems and warnings, which design C shows on the Audit button. */
  observations?: { count: number; tone: Tone; title: string; onOpen: () => void };
  onLimits: (cause: PartialCause) => void;
  onUnresolved: () => void;
}) {
  const { t, plural, formatDate } = useI18n();
  const [place, setPlace] = useState<CSSProperties | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const open = place !== null;
  const reading = partialReading(model);
  const facts = partialFacts(model);
  const close = (focus: boolean) => {
    setPlace(null);
    if (focus) trigger.current?.focus();
  };
  const show = () => {
    const rect = trigger.current?.getBoundingClientRect();
    const footer = trigger.current?.closest('footer')?.getBoundingClientRect();
    const header = document.querySelector('.app-header')?.getBoundingClientRect();
    if (!rect || !footer) return;
    const top = header?.bottom ?? 0;
    setPlace({
      right: Math.max(4, innerWidth - rect.right),
      bottom: innerHeight - footer.top + 4,
      maxHeight: `${Math.max(120, Math.floor(footer.top - top - 8))}px`,
    });
  };
  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const away = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !trigger.current?.contains(target)) setPlace(null);
    };
    const resize = () => setPlace(null);
    document.addEventListener('pointerdown', away);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('pointerdown', away);
      window.removeEventListener('resize', resize);
    };
  }, [open]);
  const keys = (event: ReactKeyboardEvent) => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
  };
  const leave = (event: FocusEvent) => {
    const next = event.relatedTarget as Node | null;
    if (next && !panel.current?.contains(next) && !trigger.current?.contains(next)) setPlace(null);
  };
  const choose = (run: () => void) => () => {
    close(true);
    run();
  };

  const at = model.delta?.current.at;
  const when = at
    ? new Date(at).toDateString() === new Date().toDateString()
      ? t('Scanned today at {time}', { time: formatDate(at, 'time') })
      : t('Scanned on {date} at {time}', {
          date: formatDate(at, 'date'),
          time: formatDate(at, 'time'),
        })
    : '';
  const projects = plural(model.roots.length, '{count} project open', '{count} projects open');
  const mode = !editingOn.length
    ? t('read-only')
    : editingOn.length === 1
      ? t('editing on in {project}', { project: editingOn[0] })
      : plural(editingOn.length, 'editing on in {count} project', 'editing on in {count} projects');
  const symlinks = model.nodes.filter(
    (node) => node.kind === 'symlink' && isFile(node) && !outsideInventory.has(node.status),
  ).length;
  const cut = reading.inventoryCut;
  const filesRows: Row[] = [
    {
      key: 'coverage',
      lead: readCount(model, files, plural),
      base: cut
        ? t('with the files past the item limit')
        : t('listed files, without folders or symlinks'),
      tone: reading.partial ? 'warning' : undefined,
      title: t(
        'Files read for references, out of all those listed (without folders or symbolic links). In a scan cut by the item limit, the total adds the files left out',
      ),
    },
    ...facts
      .filter((fact) => fact.cause !== 'relations')
      .map((fact) => ({
        key: fact.cause,
        lead: fact.text,
        base: fact.base,
        tone: 'warning' as const,
        onSelect: () => onLimits(fact.cause),
      })),
    ...(symlinks
      ? [
          {
            key: 'symlinks',
            lead: plural(symlinks, '{count} symlink', '{count} symlinks'),
            base: t('listed, not followed'),
          },
        ]
      : []),
  ];
  const referenceRows: Row[] = [
    {
      key: 'relations',
      lead: plural(model.stats.edges, '{total} relation', '{total} relations', {
        total: model.stats.edges,
      }),
      base: t('every reference, with repeats and conventions'),
      title: t(
        'All the relations of the scan: each reference counts, with its line, including repeats and self-references; relations declared in a manifest and scope conventions count here even with Conventions off',
      ),
    },
    ...facts
      .filter((fact) => fact.cause === 'relations')
      .map((fact) => ({
        key: 'relations-cut',
        lead: fact.text,
        base: fact.base,
        tone: 'warning' as const,
        onSelect: () => onLimits(fact.cause),
      })),
    {
      key: 'unresolved',
      lead: unresolved.text,
      base: t('written target with no file'),
      title: unresolved.title,
      onSelect: unresolved.count || unresolved.expected ? onUnresolved : undefined,
    },
  ];
  const groups = [
    { key: 'files', title: t('Files'), rows: filesRows },
    { key: 'references', title: t('References'), rows: referenceRows },
    ...(observations
      ? [
          {
            key: 'audit',
            title: t('Audit'),
            rows: [
              {
                key: 'observations',
                lead: plural(observations.count, '{count} observation', '{count} observations'),
                base: t('problems and warnings, without info'),
                tone: observations.count ? observations.tone : undefined,
                title: observations.title,
                onSelect: observations.onOpen,
              },
            ],
          },
        ]
      : []),
  ];

  const label = busy
    ? t('Scanning…')
    : statusDesign === 'a'
      ? t('Scan')
      : readCount(model, files, plural, compact);
  return (
    <>
      <button
        ref={trigger}
        id="status-summary-button"
        data-tour="status"
        className={`status-trigger${open ? ' active' : ''}${reading.partial ? ' tone-warning' : ''}`}
        title={
          [
            statusDesign === 'c' && compact && !busy ? readCount(model, files, plural) : '',
            reading.partial ? describePartial(reading) : '',
          ]
            .filter(Boolean)
            .join('\n') || undefined
        }
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? 'status-summary' : undefined}
        onClick={() => (open ? close(false) : show())}
        onKeyDown={keys}
        onBlur={leave}
      >
        <span>{label}</span>
        <ChevronUp className="status-trigger-arrow" size={13} aria-hidden="true" />
      </button>
      {open && (
        <div
          ref={panel}
          id="status-summary"
          className="status-summary"
          role="dialog"
          aria-label={t('Scan summary')}
          tabIndex={-1}
          style={place}
          onKeyDown={keys}
          onBlur={leave}
        >
          <div className="status-summary-head">
            {when && <p className="status-summary-when">{when}</p>}
            <p className="status-summary-mode">{t('{projects} · {mode}', { projects, mode })}</p>
          </div>
          {groups.map((group) => (
            <section key={group.key} aria-labelledby={`status-summary-${group.key}`}>
              <h3 id={`status-summary-${group.key}`}>{group.title}</h3>
              <ul>
                {group.rows.map((row) => {
                  const body = (
                    <>
                      <span className={`status-summary-lead${row.tone ? ` tone-${row.tone}` : ''}`}>
                        {row.lead}
                      </span>
                      {row.base && <span className="status-summary-base">{row.base}</span>}
                    </>
                  );
                  return (
                    <li key={row.key} data-row={row.key}>
                      {row.onSelect ? (
                        <button
                          className="status-summary-link"
                          title={row.title}
                          onClick={choose(row.onSelect)}
                        >
                          {body}
                        </button>
                      ) : (
                        <div className="status-summary-fact" title={row.title}>
                          {body}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
