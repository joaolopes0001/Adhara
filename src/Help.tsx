import type { Model } from './types';
import { Modal } from './Dialogs';
import { useI18n } from './i18n';
import { version } from '../package.json';

/** The Help dialog: how to use each part of the window, and the limits of the reading in force. */
export function HelpDialog({
  policy,
  onClose,
}: {
  policy: Model['policy'] | undefined;
  onClose: () => void;
}) {
  const { t, rich } = useI18n();
  return (
    <Modal title={t('Help')} subtitle={`v${version}`} onClose={onClose}>
      <div className="help-content">
        <details>
          <summary>{t('Open a project')}</summary>
          <p>
            {rich(
              'In the <b>Projects</b> menu, <b>Add folder</b> saves a folder as a project and opens it; <b>Open project</b> lists the saved projects.',
              { b: (chunks) => <strong>{chunks}</strong> },
            )}
          </p>
          <p>
            {rich(
              'The house button shows <b>Home</b>. On a view, <b>–</b> hides the project; <b>Close</b>, in the project menu of the tree, closes it; <b>×</b>, on Home or in Open project, forgets it.',
              { b: (chunks) => <strong>{chunks}</strong> },
            )}
          </p>
          <p>
            {rich(
              'The app does not rescan by itself: after editing files elsewhere, use <b>Rescan</b>.',
              { b: (chunks) => <strong>{chunks}</strong> },
            )}
          </p>
        </details>
        <details>
          <summary>{t('Structure and Map')}</summary>
          <p>
            {rich(
              'The <b>Structure</b> lists folders and files with their class, how many files each one points to, how many reference it and the observations. A click on a file opens the inspector.',
              { b: (chunks) => <strong>{chunks}</strong> },
            )}
          </p>
          <p>
            {rich(
              'The <b>Map</b> of a folder sums the references between its items; the number on an arrow opens the list. On a card, ↙ and ↗ are the numbers of the Structure, and “inside” counts the references between its own files. With a file selected, the Map shows its folder with the file marked: a click on the file shows its relations, and another opens the inspector.',
              { b: (chunks) => <strong>{chunks}</strong> },
            )}
          </p>
          <p>
            {rich('<b>Legend</b> names the colors and the arrows of the map.', {
              b: (chunks) => <strong>{chunks}</strong>,
            })}
          </p>
          <p>
            {rich(
              'A folder with its own AGENTS.md or CLAUDE.md opens in the same view; <b>Open beside</b>, in the inspector of the folder, gives it a view of its own, with Structure | Map, <b>Minimize</b> and <b>Close view</b>.',
              { b: (chunks) => <strong>{chunks}</strong> },
            )}
          </p>
        </details>
        <details>
          <summary>{t('Inspector')}</summary>
          <p>
            {rich(
              'Shows the text and observations of the selected file; “Loaded by …” under its name: the harness loads it by itself. Tabs: File, Relations, Evidence (the excerpt of each reference) and Notes. <b>Set as A</b> and <b>Set as B</b> fill in the Trace.',
              { b: (chunks) => <strong>{chunks}</strong> },
            )}
          </p>
          <p>
            {rich(
              '<b>Edit</b> makes a Markdown file editable, after turning editing on in the project. <b>Save</b> (Ctrl+S) never writes over a file changed on disk; <b>Undo</b> reverts the last save.',
              { b: (chunks) => <strong>{chunks}</strong> },
            )}
          </p>
        </details>
        <details>
          <summary>{t('Summary')}</summary>
          <p>
            {rich(
              '<b>Summary</b>, in the top bar: the numbers of the scan, in <b>Scan</b>, <b>Loaded</b> and <b>References</b>.',
              { b: (chunks) => <strong>{chunks}</strong> },
            )}
          </p>
        </details>
        <details>
          <summary>{t('Audit')}</summary>
          <p>
            {t(
              'Lists the observations by level: Problems, Warnings, Info and All. Patterns (cycles, repeated references, high fan-out) are kept apart, out of the count.',
            )}
          </p>
          <p>
            {t(
              'Without a path: no reference leads to the file from the entry points; orphan: no file references it.',
            )}
          </p>
          <p>
            {rich(
              'The line number opens the file at that line; the rest of the row opens the detail, with <b>Mark as expected</b> (out of the counts, in this app only) and <b>Declare in project…</b> (the excerpt for agent-architecture.json).',
              { b: (chunks) => <strong>{chunks}</strong> },
            )}
          </p>
        </details>
        <details>
          <summary>{t('Trace')}</summary>
          <p>
            {t(
              'Looks for the shortest path from A to B through the written references; “Both directions” also follows arrows backwards.',
            )}
          </p>
        </details>
        <details>
          <summary>{t('Changes')}</summary>
          <p>
            {rich(
              'Compares the current scan with the saved scan of each project: new or resolved files, relations and observations. The first scan is saved, and <b>Save current scan</b> replaces it; it stays valid after the server restarts and is erased when the project is forgotten.',
              { b: (chunks) => <strong>{chunks}</strong> },
            )}
          </p>
        </details>
        <details>
          <summary>{t('Filters')}</summary>
          <p>
            {rich(
              'Above the tree, the class and With observations filter the tree and the Structure, without changing the map. Manifests: agent-architecture.json, .mcp.json, plugin.json and manifest.json. The <b>Skills</b> tab, beside Files, lists the skills, the sub-agents and the objects declared in agent-architecture.json.',
              { b: (chunks) => <strong>{chunks}</strong> },
            )}
          </p>
          <p>
            {rich(
              '<b>Filters</b>, in the bottom bar, chooses files by their path and shows their relations or the paths between them, highlighted on the map or in their own view.',
              { b: (chunks) => <strong>{chunks}</strong> },
            )}
          </p>
        </details>
        <details>
          <summary>{t('Create an architecture')}</summary>
          <p>
            {rich(
              '<b>New architecture</b> creates a new folder with files, types and relations, after you review each file; it never overwrites a folder.',
              { b: (chunks) => <strong>{chunks}</strong> },
            )}
          </p>
        </details>
        <details>
          <summary>{t('Shortcuts')}</summary>
          <p>
            {t(
              'Ctrl+O opens a saved project · Ctrl+K searches files · Ctrl+B shows or hides the explorer · Alt+←/→ goes back and forward. The dividers accept dragging and arrow keys; double-click restores the size.',
            )}
          </p>
        </details>
        <details>
          <summary>{t('Scan limits')}</summary>
          <p>
            {t(
              '{items} items divided among the open projects, {file} MiB per file, {text} MiB of text per scan. Symbolic links are not followed.',
              {
                items: policy?.maxNodes ?? 20000,
                file: Math.round((policy?.maxFileBytes ?? 1048576) / 1048576),
                text: Math.round((policy?.maxTextBytes ?? 33554432) / 1048576),
              },
            )}
            {policy?.excluded.length
              ? ` ${t('Ignored folders: {folders}.', { folders: policy.excluded.join(', ') })}`
              : ''}{' '}
            {t(
              'A partial scan shows in the bottom bar, which opens the Summary, or in a strip that opens the Audit.',
            )}
          </p>
        </details>
      </div>
    </Modal>
  );
}
