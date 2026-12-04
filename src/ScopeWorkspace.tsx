import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowRight, ChevronRight, FolderOpen, ListTree, Network } from 'lucide-react';
import Canvas from './Canvas';
import StructureView from './StructureView';
import type { Model } from './types';
import type { Theme } from './theme';
import { dirname, scopeFor, viewMode, within } from './scopeNavigation';
import { useI18n } from './i18n';
import type { ScopeView, ViewMode } from './scopeNavigation';
import './scope-workspace.css';

/**
 * Structure | Map of one view: in its header when there are two or more views, in the top bar when it
 * is the only one. Switching replaces the current history entry (see `withMode`).
 */
export function ViewModeToggle({
  model,
  view,
  onMode,
}: {
  model: Model;
  view: ScopeView;
  onMode: (mode: ViewMode) => void;
}) {
  const { t } = useI18n();
  const name = view.path.split('/').at(-1) || view.path;
  const mode = viewMode(model, view);
  const directory = model.nodes.find((n) => n.id === view.selected)?.kind === 'directory';
  // The Map shows the context of the file only when it is already on it; the switch opens the folder.
  const fileContext = !directory && mode === 'map' && !view.folderMap;
  return (
    <span
      className="view-mode"
      role="group"
      data-tour="view-mode"
      aria-label={t('View mode of {name}', { name })}
    >
      <button
        aria-label={t('Structure of {name}', { name })}
        aria-pressed={mode === 'structure'}
        title={t('Structure: folders and files as they are on disk')}
        onClick={() => onMode('structure')}
      >
        <ListTree size={13} aria-hidden="true" />
        <span>{t('Structure')}</span>
      </button>
      <button
        aria-label={t('Map of {name}', { name })}
        aria-pressed={mode === 'map'}
        title={
          fileContext
            ? t('Map: references of the selected file')
            : t('Map: the references between the items of this folder, summed')
        }
        onClick={() => onMode('map')}
      >
        <Network size={13} aria-hidden="true" />
        <span>{t('Map')}</span>
      </button>
    </span>
  );
}

export function ScopePane({
  model,
  view,
  paths,
  active,
  theme,
  onSelect,
  onEdge,
  onMode,
  onFileContext,
  showConventions,
  parallel,
  header,
  controls,
}: {
  model: Model;
  view: ScopeView;
  paths: string[];
  active: boolean;
  theme: Theme;
  /** `inherit`: the mode of the place clicked, for a view that opens with this selection. */
  onSelect: (id: string, inherit?: ViewMode) => void;
  onEdge: (id: string) => void;
  /** Switches this view between the folder structure and the map, without a new history entry. */
  onMode: (mode: ViewMode) => void;
  /** The map of this view on the context of its selected file, instead of its folder. */
  onFileContext: () => void;
  showConventions: boolean;
  parallel: boolean;
  /**
   * The header of the view (name, location, mode, arrangement): only with two or more views. A single
   * view is named by the top bar, which also holds its Structure | Map.
   */
  header: boolean;
  controls: ReactNode;
}) {
  const { t, plural } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const inspect = (id: string) => {
    onSelect(view.selected);
    onEdge(id);
  };
  const [limit, setLimit] = useState(30);
  const node = model.nodes.find((n) => n.id === view.selected);
  const mode = viewMode(model, view);
  // The Map of a folder: a folder selected, or a file whose view was switched to Map (its folder).
  const folderShown = node?.kind === 'directory' || !!view.folderMap;
  // Structure of a file: its folder (the nearest inventoried one in this view), with the file marked.
  const folder = useMemo(() => {
    if (node?.kind === 'directory') return view.selected;
    const folders = new Set(
      model.nodes.filter((item) => item.kind === 'directory').map((item) => item.id),
    );
    let path = dirname(view.selected);
    while (path && path !== view.path && within(path, view.path) && !folders.has(path))
      path = dirname(path);
    return path && within(path, view.path) ? path : view.path;
  }, [model.nodes, node?.kind, view.selected, view.path]);
  // The map of a file is read in the folder with its own entry that holds it (the root of the view, or
  // a folder inside it entered in the same view), as in a view of that folder.
  const scope = scopeFor(view.selected, paths) ?? view.path;
  const scoped = useMemo(() => {
    const nodes = model.nodes.filter(
      (item) =>
        scopeFor(item.path, paths) === scope ||
        (node?.kind === 'directory' && dirname(item.path) === view.selected),
    );
    const ids = new Set(nodes.map((node) => node.id));
    const edges = model.edges.filter((edge) => ids.has(edge.source) || ids.has(edge.target));
    const boundaryIds = new Set(
      edges.flatMap((edge) => [edge.source, edge.target]).filter((id) => !ids.has(id)),
    );
    const boundary = model.nodes
      .filter((node) => boundaryIds.has(node.id))
      .map((node) => ({ ...node, root: null, relative: node.path }));
    const scoped: Model = {
      ...model,
      nodes: [
        ...nodes.map((node) => ({
          ...node,
          root: scope,
          relative: node.path === scope ? '.' : node.path.slice(scope.length + 1),
        })),
        ...boundary,
      ],
      edges,
      roots: [
        {
          path: scope,
          name: scope.split('/').at(-1) || scope,
          parent: null,
          level: 0,
          entries: nodes.filter((node) => node.kind === 'entry').map((node) => node.id),
        },
      ],
    };
    return scoped;
  }, [model, paths, scope, view.selected, node?.kind]);
  // The references that cross the edge of the folder on the screen (the Structure's folder), at any depth.
  const crossing = useMemo(
    () =>
      model.edges.filter(
        (edge) =>
          within(edge.source, folder) !== within(edge.target, folder) &&
          (showConventions || edge.kind !== 'scope'),
      ),
    [model.edges, folder, showConventions],
  );
  /** The whole path of an end, from its open project (`acme/teams/billing/AGENTS.md`), never cut to a name. */
  const place = (path: string) => {
    const root = model.roots
      .filter((item) => within(path, item.path))
      .sort((a, b) => b.path.length - a.path.length)[0];
    return root ? `${root.name}/${path.slice(root.path.length + 1)}`.replace(/\/$/, '') : path;
  };
  return (
    <section
      className={`scope-pane ${parallel ? 'parallel' : ''}`}
      data-scope={view.path}
      data-active={active}
      aria-label={t('Folder panel: {path}', { path: view.path })}
    >
      {header && (
        <header className="scope-header">
          <button className="scope-name" title={view.path} onClick={() => onSelect(view.path)}>
            <FolderOpen size={14} />
            <strong>{view.path.split('/').at(-1)}</strong>
          </button>
          <div className="scope-location" title={view.selected}>
            <ChevronRight size={12} />
            <button onClick={() => onSelect(view.selected)}>
              {view.selected === view.path ? '.' : view.selected.slice(view.path.length + 1)}
            </button>
          </div>
          <ViewModeToggle model={model} view={view} onMode={onMode} />
          {controls}
        </header>
      )}
      {mode === 'structure' ? (
        <StructureView
          model={model}
          directory={folder}
          highlight={node?.kind === 'directory' ? undefined : view.selected}
          showConventions={showConventions}
          onSelect={(id) => onSelect(id, 'structure')}
        />
      ) : (
        <Canvas
          contextPath={scope}
          fullModel={model}
          overviewPath={folderShown ? folder : scope}
          theme={theme}
          model={scoped}
          selected={folderShown ? '' : view.selected}
          marked={folderShown && node?.kind !== 'directory' ? view.selected : undefined}
          trace={null}
          // On the map of the folder of the selected file, a click on its card shows its map.
          onSelect={(id) =>
            view.folderMap && node?.kind !== 'directory' && id === view.selected
              ? onFileContext()
              : onSelect(id, 'map')
          }
          onEdge={inspect}
          showConventions={showConventions}
        />
      )}
      {/* The map of a folder shows its own references that leave it. */}
      {crossing.length > 0 && !(mode === 'map' && folderShown) && (
        <div className="scope-crossing">
          <button
            className="scope-crossing-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            <ArrowRight size={13} />
            {plural(
              crossing.length,
              '{count} reference between this folder and another',
              '{count} references between this folder and others',
            )}{' '}
            <ChevronRight size={12} />
          </button>
          {expanded && (
            <div className="scope-crossing-list">
              {crossing.slice(0, limit).map((edge) => (
                <div key={edge.id}>
                  <button
                    className="path-tail"
                    title={edge.source}
                    onClick={() => onSelect(edge.source)}
                  >
                    <bdi>{place(edge.source)}</bdi>
                  </button>
                  <button
                    aria-label={t('View the evidence of the reference {id}', { id: edge.id })}
                    onClick={() => inspect(edge.id)}
                  >
                    →
                  </button>
                  <button
                    className="path-tail"
                    title={edge.target}
                    onClick={() => onSelect(edge.target)}
                  >
                    <bdi>{place(edge.target)}</bdi>
                  </button>
                </div>
              ))}
              {crossing.length > limit && (
                <button onClick={() => setLimit((value) => value + 30)}>
                  {t('Show more ({count})', { count: crossing.length - limit })}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
