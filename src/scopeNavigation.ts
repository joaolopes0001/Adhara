import type { Model } from './types';

/**
 * How a view presents its selection: the folder structure (list/tree of the file system) or the map of
 * references. Undefined means the default for the selection: a folder shows its structure, a file its map
 * (only a view that never received a selection of the user has no mode of its own).
 */
export type ViewMode = 'structure' | 'map';
/**
 * `folderMap`: the Map shows the folder of the selected file (the folder its Structure shows), with the
 * file's card marked, instead of the file's context. Set by the switch to Map; a selection made on the
 * map, a click on the marked card, or the file chosen again elsewhere when it has no card shows the
 * context.
 */
export type ScopeView = { path: string; selected: string; mode?: ViewMode; folderMap?: true };
export type Visit = { selected: string; views: ScopeView[] };
export const within = (path: string, directory: string) =>
  path === directory || path.startsWith(directory.endsWith('/') ? directory : directory + '/');
export const dirname = (path: string) =>
  path === '/' ? '' : path.slice(0, path.lastIndexOf('/')) || '/';
export function scopePaths(model: Model): string[] {
  return [
    ...new Set([
      ...model.roots.map((root) => root.path),
      ...model.nodes
        .filter((node) => node.kind === 'entry' && node.status === 'resolved')
        .map((node) => dirname(node.path)),
    ]),
  ].sort((a, b) => a.length - b.length || a.localeCompare(b));
}
const scopeIndexes = new WeakMap<string[], Set<string>>();
export function scopeFor(path: string, paths: string[]) {
  let index = scopeIndexes.get(paths);
  if (!index) {
    index = new Set(paths);
    scopeIndexes.set(paths, index);
  }
  for (let candidate = path; candidate; candidate = dirname(candidate))
    if (index.has(candidate)) return candidate;
  return undefined;
}
/** Mode actually shown by a view: the explicit choice, or the default for what it has selected. */
export function viewMode(model: Model, view: ScopeView): ViewMode {
  return (
    view.mode ??
    (model.nodes.find((node) => node.id === view.selected)?.kind === 'directory'
      ? 'structure'
      : 'map')
  );
}
/**
 * The folder a view shows for its selection, in its Structure and in the map of a folder: the folder
 * selected, or the nearest inventoried folder of the selected file inside the view.
 */
export function viewFolder(model: Model, view: ScopeView): string {
  const folders = new Set(
    model.nodes.filter((item) => item.kind === 'directory').map((item) => item.id),
  );
  if (folders.has(view.selected)) return view.selected;
  let path = dirname(view.selected);
  while (path && path !== view.path && within(path, view.path) && !folders.has(path))
    path = dirname(path);
  return path && within(path, view.path) ? path : view.path;
}
/** The open view that shows a path: the one whose folder holds it and is the deepest. */
export function viewFor(path: string, views: ScopeView[]): ScopeView | undefined {
  let found: ScopeView | undefined;
  for (const view of views)
    if (within(path, view.path) && (!found || view.path.length > found.path.length)) found = view;
  return found;
}
/**
 * Next history entry for a selection. Every opened root has its view, and a folder opened beside (see
 * `beside`) keeps its own while it is read; nothing else opens a view, so entering a folder with its own
 * entry stays in the view the user is in. The selection goes to the view with the deepest folder that
 * holds it. A view whose selection no longer exists shows its folder, and one whose selection is now
 * held by a deeper view shows its nearest folder outside it, never a file chosen for the user. The view
 * that receives the selection keeps the mode it shows (Structure or Map): only its own switch changes it,
 * never a new selection or a re-reading. A view that opens with this selection takes `inherit`, the mode
 * of the view the user was in, when there is one; without it, the default for what it shows.
 */
export function visit(
  model: Model | undefined,
  previous: Visit,
  selected: string,
  inherit?: ViewMode,
): Visit {
  if (!selected || !model) return { selected, views: [] };
  const roots = model.roots.map((root) => root.path);
  if (!roots.some((root) => within(selected, root))) return { selected, views: previous.views };
  const ids = new Set(model.nodes.map((node) => node.id));
  const folders = new Set(
    model.nodes.filter((node) => node.kind === 'directory').map((node) => node.id),
  );
  const kept = previous.views.filter(
    (view) =>
      roots.includes(view.path) ||
      (folders.has(view.path) && roots.some((root) => within(view.path, root))),
  );
  const known = new Set(kept.map((view) => view.path));
  // Every opened project keeps a view of its root, also when the previous entry had none (Home).
  for (const path of roots) if (!known.has(path)) kept.push({ path, selected: path });
  const owner = (path: string) => viewFor(path, kept)?.path;
  const views = kept.map((view) => {
    if (ids.has(view.selected) && owner(view.selected) === view.path) return view;
    let path =
      ids.has(view.selected) && within(view.selected, view.path) ? view.selected : view.path;
    while (path !== view.path && (owner(path) !== view.path || !folders.has(path)))
      path = dirname(path);
    return { path: view.path, selected: path, ...(view.mode && { mode: view.mode }) };
  });
  const active = owner(selected);
  return {
    selected,
    views: views.map((view) => {
      if (view.path !== active) return view;
      if (known.has(view.path) && view.selected === selected) return view;
      const mode = known.has(view.path) ? viewMode(model, view) : inherit;
      return mode ? { path: view.path, selected, mode } : { path: view.path, selected };
    }),
  };
}
/**
 * A new history entry with a view of the folder `path` beside the others, on that folder, in the mode
 * `inherit` (the one of the view the user was in). The view that showed something inside it goes back to
 * the folder that holds it.
 */
export function beside(
  model: Model | undefined,
  previous: Visit,
  path: string,
  inherit?: ViewMode,
): Visit {
  if (previous.views.some((view) => view.path === path))
    return visit(model, previous, path, inherit);
  const opened: ScopeView = { path, selected: path, ...(inherit && { mode: inherit }) };
  return visit(model, { ...previous, views: [...previous.views, opened] }, path, inherit);
}
/** Mode of the view that shows the selection of an entry, or undefined on Home. */
export function activeMode(model: Model | undefined, entry: Visit): ViewMode | undefined {
  if (!model || !entry.selected) return undefined;
  const view = viewFor(entry.selected, entry.views);
  return view && viewMode(model, view);
}
/**
 * The same history entry with one view switched between structure and map (no new entry). The Map opens on
 * the folder the Structure was showing, also when a file is selected in it.
 */
export function withMode(entry: Visit, path: string, mode: ViewMode): Visit {
  return {
    ...entry,
    views: entry.views.map((view) => {
      if (view.path !== path) return view;
      const { folderMap: _shown, ...rest } = view;
      return mode === 'map' ? { ...rest, mode, folderMap: true } : { ...rest, mode };
    }),
  };
}
/** The same history entry with the map of one view on the context of its selected file (no new entry). */
export function withFileContext(entry: Visit, path: string): Visit {
  return {
    ...entry,
    views: entry.views.map((view) => {
      if (view.path !== path) return view;
      const { folderMap: _shown, ...rest } = view;
      return rest;
    }),
  };
}
