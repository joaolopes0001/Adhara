import type { FileNode, Model } from './types';
import { plural, t } from './i18n';

/**
 * Whether a reading is partial, and why: the same rule as the `analysis-partial` finding of `aae audit`
 * (server/audit.py), which makes the CLI answer `inconclusive`. A reading is partial when the reader left
 * an issue `limit` or `unreadable`, a text was analysed in part or skipped, or the stats say the
 * inventory or the relations were cut.
 */
export type PartialCause = 'inventory' | 'relations' | 'text' | 'unreadable' | 'depth';

/** The causes in the order the Summary lists them. */
const causeOrder: PartialCause[] = ['inventory', 'text', 'unreadable', 'depth', 'relations'];
/** Words of one cause, in the active language. */
function causeWord(cause: PartialCause) {
  switch (cause) {
    case 'inventory':
      return t('item limit');
    case 'text':
      return t('text limit');
    case 'unreadable':
      return t('unreadable file');
    case 'depth':
      return t('JSON beyond the depth read');
    case 'relations':
      return t('relation cap');
  }
}

export type PartialReading = {
  partial: boolean;
  causes: PartialCause[];
  /** The inventory limit left folders out: the only cause shown as a strip across the window. */
  inventoryCut: Model['stats']['inventory'] | null;
};

/** The ids of the files outside the projects (`model.external`). */
const listedIds = (model: Model) =>
  new Set(model.nodes.filter((node) => node.listRoot).map((node) => node.id));

export function partialReading(model: Model | undefined): PartialReading {
  if (!model) return { partial: false, causes: [], inventoryCut: null };
  const causes = new Set<PartialCause>();
  const inventory = model.stats.inventory;
  const inventoryCut = inventory && !inventory.complete ? inventory : null;
  if (inventoryCut) causes.add('inventory');
  if (model.stats.relations?.complete === false) causes.add('relations');
  // The files outside the projects (`listRoot`) are not part of the scan of a project, as in the CLI.
  const listed = listedIds(model);
  for (const node of model.nodes) {
    if (node.listRoot) continue;
    if (node.skippedBy === 'unreadable') causes.add('unreadable');
    else if (node.skippedBy) causes.add('text');
    else if (node.analysis === 'skipped') causes.add('text');
    if (node.analysis === 'partial') causes.add('depth');
  }
  const issues = model.issues.filter((issue) => !issue.node || !listed.has(issue.node));
  if (issues.some((issue) => issue.code === 'unreadable')) causes.add('unreadable');
  const partial =
    causes.size > 0 ||
    issues.some((issue) => issue.code === 'limit' || issue.code === 'unreadable');
  return {
    partial,
    causes: causeOrder.filter((cause) => causes.has(cause)),
    inventoryCut,
  };
}

/** The tooltip of “Partial scan” in the bottom bar: the causes found, and what they mean for absent observations. */
export function describePartial(reading: PartialReading) {
  const words = causeOrder.filter((cause) => reading.causes.includes(cause)).map(causeWord);
  return words.length
    ? t('Partial scan ({causes}): an observation may be missing.', { causes: words.join(', ') })
    : t('Partial scan: an observation may be missing.');
}

/** One cause of a partial scan as the Summary lists it: the fact with its count, and its base. */
export type PartialFact = { cause: PartialCause; text: string; base: string };

/**
 * Each cause of a partial scan, in the order of `causeOrder`: "1 file not read" (larger than the size
 * limit), "2 read failures", "3 items not listed"… Empty for a complete reading, and for a limit issue that
 * none of the causes names (a reader of a newer version): the summary then has only the coverage in the
 * warning colour.
 */
export function partialFacts(model: Model | undefined): PartialFact[] {
  const reading = partialReading(model);
  if (!model || !reading.partial) return [];
  const skipped = new Map<string, FileNode['skippedBy']>(),
    unreadable = new Set<string>(),
    depth = new Set<string>();
  const listed = listedIds(model);
  for (const node of model.nodes) {
    if (node.listRoot) continue;
    if (node.skippedBy === 'unreadable') unreadable.add(node.id);
    else if (node.skippedBy || node.analysis === 'skipped') skipped.set(node.id, node.skippedBy);
    if (node.analysis === 'partial') depth.add(node.id);
  }
  for (const issue of model.issues)
    if (issue.code === 'unreadable' && !(issue.node && listed.has(issue.node)))
      unreadable.add(issue.node ?? issue.id);
  const by = new Set(skipped.values());
  const inventory = model.stats.inventory;
  const relations = model.stats.relations;
  const fact = (cause: PartialCause): PartialFact => {
    switch (cause) {
      case 'inventory':
        return {
          cause,
          text: inventory?.lookupComplete
            ? plural(inventory.omitted, '{count} item not listed', '{count} items not listed')
            : plural(
                inventory?.omitted ?? 0,
                'at least {count} item not listed',
                'at least {count} items not listed',
              ),
          base: t('item limit of the scan'),
        };
      case 'text':
        return {
          cause,
          text: plural(skipped.size, '{count} file not read', '{count} files not read'),
          base:
            by.size === 1 && by.has('size')
              ? t('larger than the size limit')
              : by.size === 1 && by.has('budget')
                ? t('beyond the text budget of the scan')
                : t('size limit or text budget'),
        };
      case 'unreadable':
        return {
          cause,
          text: plural(unreadable.size, '{count} read failure', '{count} read failures'),
          base: t('failed to open, list or decode'),
        };
      case 'depth':
        return {
          cause,
          text: plural(depth.size, '{count} file partly read', '{count} files partly read'),
          base: t('JSON beyond the depth read'),
        };
      case 'relations':
        return {
          cause,
          text: plural(
            relations?.omitted ?? 0,
            '{count} relation left out',
            '{count} relations left out',
          ),
          base: t('limit of {max} relations', { max: relations?.max ?? 0 }),
        };
    }
  };
  return reading.causes.map(fact);
}

/**
 * Why a folder is `partial` or `unread`, as the reader says for that folder (`leftOutBy`): the inventory limit
 * (`limit`), what it could not read there (`unreadable`: a name that is not valid UTF-8, or a listing that
 * failed), or both. Without the field, the limit.
 */
export function listingCauses(node: FileNode) {
  const by = node.leftOutBy ?? ['limit'];
  return { limit: by.includes('limit'), unreadable: by.includes('unreadable') };
}

/** "at least " when the count of items left out below a folder is a minimum (`omittedMinimum`). */
export function omittedAtLeast(node: FileNode) {
  return node.omittedMinimum ? t('at least') + ' ' : '';
}

/** The strip's sentence when the inventory limit left items out of the reading. */
export function describeInventoryCut(inventory: NonNullable<PartialReading['inventoryCut']>) {
  return inventory.lookupComplete
    ? plural(
        inventory.omitted,
        'Partial scan: {count} item not listed.',
        'Partial scan: {count} items not listed.',
      )
    : plural(
        inventory.omitted,
        'Partial scan: at least {count} item not listed.',
        'Partial scan: at least {count} items not listed.',
      );
}
