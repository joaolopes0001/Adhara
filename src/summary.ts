/**
 * The numbers of the Summary (SummaryPanel.tsx), from the model already loaded: what the scan listed and read,
 * and the references of a project and of a folder. Pure.
 *
 * `project` is an opened root, or '' for every open project. A file belongs to the most specific opened root
 * that holds it (`projectOf`), as in the Audit's project filter, so a nested project's files are not counted
 * again in its parent.
 */
import { folderSums } from './folderMap';
import type { FolderSums } from './folderMap';
import { nodeIndex, projectOf } from './observations';
import type { FileNode, Model } from './types';
import { isCountedFile, isFile, outsideInventory } from './types';

/** Value of the project choice that keeps every open project. */
export const everyProject = '';

/**
 * Whether a path counts for a project. The files read outside the projects (`listRoot`) never do, and for
 * every project a path counts only when some opened project holds it.
 */
function member(model: Model, project: string) {
  const outside = new Set<string>();
  for (const node of model.nodes) if (node.listRoot) outside.add(node.id);
  return (path: string | null | undefined) => {
    if (!path || outside.has(path)) return false;
    const holder = projectOf(model.roots, path);
    return project ? holder?.path === project : !!holder;
  };
}

/** The extension as the Summary groups files by it: from the last dot, in lower case; '' for none (`Makefile`, `.env`). */
export function extensionOf(name: string) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

export type ScanFacts = {
  /** Files listed, without folders or symbolic links: `read` + `otherTypes` + `limited` + `failed`. */
  listed: number;
  /** Texts read for references (`stats.parsed`), those read in part included. */
  read: number;
  /** Of `read`, JSON read only up to the parser's depth. */
  partlyRead: number;
  /** Files of a type the reader does not read, by extension (the most first). */
  otherTypes: number;
  extensions: { extension: string; count: number }[];
  /** Texts left out by the size limit or the text budget, and which of the two. */
  limited: number;
  limitedBy: ('size' | 'budget')[];
  /** Texts the reader failed to open or decode. */
  failed: number;
  /** Folders or names the reader failed to list (a name that is not UTF-8, a folder it could not open): outside `listed`. */
  unlisted: number;
  symlinks: number;
};

/** What the scan listed and read, in four parts that add up to the files listed. */
export function scanFacts(model: Model, project = everyProject): ScanFacts {
  const inside = member(model, project);
  const facts: ScanFacts = {
    listed: 0,
    read: 0,
    partlyRead: 0,
    otherTypes: 0,
    extensions: [],
    limited: 0,
    limitedBy: [],
    failed: 0,
    unlisted: 0,
    symlinks: 0,
  };
  const extensions = new Map<string, number>();
  const by = new Set<'size' | 'budget'>();
  for (const node of model.nodes) {
    if (!isFile(node) || outsideInventory.has(node.status) || !inside(node.id)) continue;
    if (node.kind === 'symlink') {
      facts.symlinks++;
      continue;
    }
    facts.listed++;
    if (node.analysis === 'parsed' || node.analysis === 'partial') {
      facts.read++;
      if (node.analysis === 'partial') facts.partlyRead++;
    } else if (node.skippedBy === 'unreadable') facts.failed++;
    else if (node.analysis === 'skipped' || node.skippedBy) {
      facts.limited++;
      by.add(node.skippedBy === 'size' ? 'size' : 'budget');
    } else {
      facts.otherTypes++;
      const extension = extensionOf(node.name);
      extensions.set(extension, (extensions.get(extension) ?? 0) + 1);
    }
  }
  facts.extensions = [...extensions]
    .map(([extension, count]) => ({ extension, count }))
    .sort((a, b) => b.count - a.count || a.extension.localeCompare(b.extension));
  facts.limitedBy = (['size', 'budget'] as const).filter((cause) => by.has(cause));
  const nodes = nodeIndex(model);
  facts.unlisted = new Set(
    model.issues
      .filter((issue) => issue.code === 'unreadable' && inside(issue.node))
      .map((issue) => issue.node ?? issue.id)
      .filter((id) => {
        const node = nodes.get(id);
        return !node || !isCountedFile(node);
      }),
  ).size;
  return facts;
}

/**
 * The items the inventory limit left out of `project` (folders and files on disk not listed), and whether that
 * is a minimum; null when the limit cut nothing there. With several projects open, a project's share is that of
 * its first-level folders; with one, or for every project, the whole count of the scan.
 */
export function inventoryCut(model: Model, project = everyProject) {
  const inventory = model.stats.inventory;
  if (inventory.complete) return null;
  const omitted =
    !project || model.roots.length === 1
      ? inventory.omitted
      : inventory.byTopLevel
          .filter((item) => item.root === project)
          .reduce((sum, item) => sum + Math.max(0, item.onDisk - item.inventoried), 0);
  return omitted > 0 ? { omitted, atLeast: !inventory.lookupComplete } : null;
}

/**
 * The open projects whose Summary shows a cause of a partial scan (a text not read, a read failure, a JSON
 * read in part, a listing failure, items not listed), in the order of the roots; every open project when a
 * cause has no project (the relation cap, or a limit or failure the reader left outside every file).
 */
export function partialProjects(model: Model): string[] {
  const all = model.roots.map((root) => root.path);
  if (model.stats.relations?.complete === false) return all;
  const found = all.filter((project) => {
    const facts = scanFacts(model, project);
    return (
      facts.limited ||
      facts.failed ||
      facts.partlyRead ||
      facts.unlisted ||
      inventoryCut(model, project) !== null
    );
  });
  const placed = model.issues.every(
    (issue) =>
      (issue.code !== 'limit' && issue.code !== 'unreadable') ||
      !!projectOf(model.roots, issue.node),
  );
  return placed && found.length ? found : all;
}

export type ReferenceFacts = {
  /** References written in the files of the project; each line counts, repeats included; no scope arrow. */
  written: number;
  /** `written` by syntax (the kind of the relation), the most first. */
  bySyntax: { kind: string; count: number }[];
  /** Distinct targets with no file, of the references written there, without the settled ones. */
  notFound: number;
  /** Distinct targets with no file whose references were all marked as expected. */
  expected: number;
};

/**
 * The distinct targets with no file of the references written in a project: those counted as not found, and
 * those whose references were all marked as expected (`settled`). The Summary and the Audit's note count them.
 */
export function unresolvedTargets(model: Model, project: string, settled: Set<string>) {
  const inside = member(model, project);
  const nodes = nodeIndex(model);
  const missing = new Set<string>(),
    expected = new Set<string>();
  for (const edge of model.edges)
    if (
      edge.kind !== 'scope' &&
      inside(edge.origin) &&
      nodes.get(edge.target)?.kind === 'unresolved'
    )
      (settled.has(edge.target) ? expected : missing).add(edge.target);
  return { missing, expected };
}

/** The references written in a project (`settled`: the targets whose references were all marked as expected). */
export function referenceFacts(
  model: Model,
  project: string,
  settled: Set<string>,
): ReferenceFacts {
  const inside = member(model, project);
  const kinds = new Map<string, number>();
  let written = 0;
  for (const edge of model.edges) {
    if (edge.kind === 'scope' || !inside(edge.origin)) continue;
    written++;
    kinds.set(edge.kind, (kinds.get(edge.kind) ?? 0) + 1);
  }
  const { missing, expected } = unresolvedTargets(model, project, settled);
  return {
    written,
    bySyntax: [...kinds]
      .map(([kind, count]) => ({ kind, count }))
      .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind)),
    notFound: missing.size,
    expected: expected.size,
  };
}

export type FolderFacts = {
  sums: FolderSums;
  folders: number;
  files: number;
  symlinks: number;
};

/** The references of one folder, as its map sums them without the scope arrows, and its items by kind. */
export function folderFacts(model: Model, folder: string): FolderFacts {
  const sums = folderSums(model, folder);
  let folders = 0,
    files = 0,
    symlinks = 0;
  for (const item of sums.items)
    if (item.folder) folders++;
    else if (item.node.kind === 'symlink') symlinks++;
    else files++;
  return { sums, folders, files, symlinks };
}

/** A file's path as the Summary writes it: from its project, with the project's name when it is another one. */
export function placeOf(model: Model, path: string, project = everyProject) {
  const root = projectOf(model.roots, path);
  if (!root) return path;
  if (path === root.path) return root.name;
  const relative = path.slice(root.path.length + 1);
  return project && root.path === project ? relative : `${root.name}/${relative}`;
}

/** A node the Summary may select: an inventoried file or folder, never a reference placeholder. */
export const selectable = (node: FileNode | undefined) =>
  !!node && node.kind !== 'unresolved' && !outsideInventory.has(node.status);
