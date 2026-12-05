/**
 * The numbers of the Summary (SummaryPanel.tsx), from the model already loaded: what the scan listed and read,
 * what each harness loads from the project's files, and the references of a project and of a folder. Pure.
 *
 * `project` is an opened root, or '' for every open project. A file belongs to the most specific opened root
 * that holds it (`projectOf`), as in the Audit's project filter, so a nested project's files are not counted
 * again in its parent.
 */
import { folderSums } from './folderMap';
import type { FolderSums } from './folderMap';
import { nodeIndex, projectOf } from './observations';
import type { AlwaysLoaded, FileNode, Harness, Issue, Model, Relation } from './types';
import { isCountedFile, isFile, outsideInventory } from './types';

/** Value of the project choice that keeps every open project. */
export const everyProject = '';

function member(model: Model, project: string) {
  return (path: string | null | undefined) =>
    !project || (!!path && projectOf(model.roots, path)?.path === project);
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

/** What makes a hook's script worth a word: the observation of the reader about that hook. */
export type HookState = { code: string; issue: Issue };
export type HookFact = {
  edge: Relation;
  /** From the evidence (`Event[matcher]: command`); '' when the evidence was cut before them. */
  event: string;
  matcher: string;
  states: HookState[];
};

const HOOK_EVIDENCE = /^(\w+)(?:\[(.*?)\])?: /;
const HOOK_CODES = ['broken', 'hook-not-executable', 'hook-local-only', 'hook-external'];

/**
 * The hooks of a project that run a script (a `hook` relation), in the order of their file and line, with
 * the event and the matcher, and the observations about each one. A hook whose command names no file (a
 * program on the PATH, inline code) is not a relation, and is not here.
 */
export function hookFacts(model: Model, project = everyProject): HookFact[] {
  const inside = member(model, project);
  const observations = new Map<string, Issue[]>();
  for (const issue of model.issues) {
    if (!HOOK_CODES.includes(issue.code) || !issue.node) continue;
    const key = `${issue.node}\n${issue.line}`;
    observations.set(key, [...(observations.get(key) ?? []), issue]);
  }
  const hooks = model.edges.filter((edge) => edge.kind === 'hook' && inside(edge.origin));
  const perLine = new Map<string, number>();
  for (const edge of hooks) {
    const key = `${edge.origin}\n${edge.line}`;
    perLine.set(key, (perLine.get(key) ?? 0) + 1);
  }
  return hooks
    .sort((a, b) => a.origin.localeCompare(b.origin) || a.line - b.line)
    .map((edge) => {
      const said = HOOK_EVIDENCE.exec(edge.evidence);
      const found = observations.get(`${edge.origin}\n${edge.line}`) ?? [];
      // Several hooks may share a line (a settings file written on one line). The local-only observation
      // is about the whole command: it has the hook's evidence, or names the command its evidence ends
      // with; alone on its line, it is the hook's. The others name the script as written. One state per
      // code.
      const command = said ? edge.evidence.slice(said[0].length) : '';
      const alone = perLine.get(`${edge.origin}\n${edge.line}`) === 1;
      const states = found
        .filter((issue) =>
          issue.code !== 'hook-local-only'
            ? issue.target === edge.raw
            : issue.evidence
              ? issue.evidence === edge.evidence
              : command
                ? issue.target === command
                : alone,
        )
        .filter(
          (issue, index, all) => all.findIndex((other) => other.code === issue.code) === index,
        )
        .sort((a, b) => HOOK_CODES.indexOf(a.code) - HOOK_CODES.indexOf(b.code))
        .map((issue) => ({ code: issue.code, issue }));
      const event = said?.[1] ?? found.find((issue) => issue.event)?.event ?? '';
      return { edge, event, matcher: said?.[2] ?? '', states };
    });
}

/** The hooks declared by the settings of one folder, or by the files of one plugin. */
export type HookGroup = {
  /** The folder that holds the `.claude/` of the settings, or the folder of the plugin. */
  folder: string;
  /** The folder is an opened root. */
  root: boolean;
  /** The files that declare them, in the order of `hooks`. */
  files: string[];
  hooks: HookFact[];
};

const SETTINGS = ['/.claude/settings.json', '/.claude/settings.local.json'];

/**
 * The hooks grouped by where they are declared, the root of the project first, then the other folders by
 * path. Only where each one is written: whether a session started elsewhere runs the settings of a folder is
 * not something the reader checks.
 */
export function hookGroups(model: Model, hooks: HookFact[]): HookGroup[] {
  const plugins = (model.stats.conventions?.detected ?? [])
    .filter((item) => item.harness === 'claude-plugin')
    .map((item) => item.base)
    .sort((a, b) => b.length - a.length);
  const folderOf = (origin: string) => {
    const setting = SETTINGS.find((suffix) => origin.endsWith(suffix));
    if (setting) return origin.slice(0, -setting.length);
    return (
      plugins.find((base) => origin.startsWith(base + '/')) ??
      origin.slice(0, origin.lastIndexOf('/'))
    );
  };
  const roots = new Set(model.roots.map((root) => root.path));
  const groups = new Map<string, HookGroup>();
  for (const hook of hooks) {
    const folder = folderOf(hook.edge.origin);
    const group = groups.get(folder) ?? { folder, root: roots.has(folder), files: [], hooks: [] };
    if (!group.files.includes(hook.edge.origin)) group.files.push(hook.edge.origin);
    group.hooks.push(hook);
    groups.set(folder, group);
  }
  return [...groups.values()].sort(
    (a, b) => Number(b.root) - Number(a.root) || a.folder.localeCompare(b.folder),
  );
}

export type LoadedFile = { node: string; rule?: string; via?: string; bytes: number | null };
export type LoadedGroup = {
  harness: Harness;
  /** The detected base: an opened root, or the folder of a plugin. */
  base: string;
  /** What it loads at the start of every session; null for a plugin, which loads only on demand. */
  always: { files: LoadedFile[]; bytes: number; complete: boolean } | null;
  /** What it loads when invoked or when a file it covers is read, by rule of its table. */
  onDemand: { rule: string; files: string[] }[];
};

const HARNESS_ORDER: Harness[] = ['claude-code', 'claude-plugin', 'agents-md'];

/**
 * One group per harness detected in the project: what it loads always (from the API, `alwaysLoaded`) with the
 * size of each file, and what it loads on demand (the trigger rules of `stats.conventions`). Only the files of
 * the open projects: what a harness loads from the user's home folder is not read.
 */
export function loadedGroups(model: Model, project = everyProject): LoadedGroup[] {
  const conventions = model.stats.conventions;
  if (!conventions?.enabled) return [];
  const inside = member(model, project);
  const nodes = nodeIndex(model);
  const roots = model.roots.map((root) => root.path);
  const detected = (conventions.detected ?? [])
    .filter((item) => inside(item.base))
    .sort(
      (a, b) =>
        roots.indexOf(a.root) - roots.indexOf(b.root) ||
        HARNESS_ORDER.indexOf(a.harness) - HARNESS_ORDER.indexOf(b.harness) ||
        a.base.localeCompare(b.base),
    );
  return detected.map(({ harness, base }) => {
    const home = projectOf(model.roots, base)?.path;
    const loaded: AlwaysLoaded | undefined = model.alwaysLoaded?.[base]?.[harness];
    const files = (loaded?.files ?? []).map((item) => ({
      node: item.node,
      rule: item.rule,
      via: item.via,
      bytes: nodes.get(item.node)?.bytes ?? null,
    }));
    return {
      harness,
      base,
      always:
        harness === 'claude-plugin'
          ? null
          : {
              files,
              bytes: files.reduce((sum, item) => sum + (item.bytes ?? 0), 0),
              complete: (loaded?.complete ?? true) && files.every((item) => item.bytes !== null),
            },
      // Only the files of the harness's project, as the Scan counts them: a nested project's are in its own.
      onDemand: (conventions.rules ?? [])
        .filter(
          (rule) => rule.harness === harness && rule.base === base && rule.loads === 'trigger',
        )
        .map((rule) => ({
          rule: rule.rule,
          files: rule.files.filter((file) => projectOf(model.roots, file)?.path === home),
        }))
        .filter((rule) => rule.files.length > 0),
    };
  });
}

const OWN_FILES = ['CLAUDE.md', 'AGENTS.md'];

/**
 * The folders of a project below its root that hold their own `CLAUDE.md`, `AGENTS.md` or `.claude` folder,
 * with what each holds, in the order of their paths. What is inside a `.claude` folder is part of it.
 */
export function ownInstructions(model: Model, project = everyProject) {
  const inside = member(model, project);
  const roots = new Set(model.roots.map((root) => root.path));
  const found = new Map<string, string[]>();
  for (const node of model.nodes) {
    const own =
      node.kind === 'directory'
        ? node.name === '.claude'
        : isCountedFile(node) && OWN_FILES.includes(node.name);
    if (!own || outsideInventory.has(node.status) || !inside(node.id)) continue;
    const root = projectOf(model.roots, node.id);
    const below = root ? node.id.slice(root.path.length + 1).split('/') : [];
    if (below.slice(0, -1).includes('.claude')) continue;
    const folder = node.id.slice(0, node.id.lastIndexOf('/'));
    if (roots.has(folder)) continue;
    found.set(folder, [...(found.get(folder) ?? []), node.name]);
  }
  const order = [...OWN_FILES, '.claude'];
  return [...found]
    .map(([folder, names]) => ({
      folder,
      names: names.sort((a, b) => order.indexOf(a) - order.indexOf(b)),
    }))
    .sort((a, b) => a.folder.localeCompare(b.folder));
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
