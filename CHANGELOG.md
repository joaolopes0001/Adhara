# Changelog

Visible changes to Adhara, one entry per version, with the date. What has not been released yet goes under an **Unreleased** section at the top, which becomes the entry of the next version.

## Unreleased

- **Name:** the app is now called Adhara. The window, the menu entry and the messages say Adhara, and it opens with the `adhara` command, installed in `~/.local/share/adhara`. The installer moves the folder of 1.0.0 (`~/.local/share/agent-architecture-explorer`) there in a single rename, with the state, and leaves at the old name a folder that holds only `state`, a link to the new state, so code of 1.0.0 still on the machine reads the same state and `protected-paths.txt`. Once the new command and menu entry are written, it removes the old ones when they still point at the old folder. It changes nothing while the old server is running or a server holds the old state, when `~/.local/share/adhara` is a link to the old folder or either name is not a folder, and moves nothing if both folders exist. Until the move, the CLI and a server started from a clone use the old state, and the old state's `protected-paths.txt` counts as long as it is there. With a 1.0.0 server on the port, `adhara` stops with a message instead of opening the app. The `aae` command, the `AAE_*` variables and `agent-architecture.json` keep their names.
- **One server per state folder:** a server holds `state/server.lock` while it runs, and a second server started on the same state folder stops with a message, instead of each saving its own copy of the state over the other's.
- **Launcher files:** `launch.lock`, `server.json` and `server.log` are now readable and writable only by their owner, and a new state folder is created for the owner only. Another user of the machine could open the launch lock and hold it, so that the app never opened.
- **Documentation in English:** every document is now in English. `docs/guia-de-uso.md`, `docs/modelo-e-leitura.md` and `docs/posicionamento-visual.md` became `docs/user-guide.md`, `docs/reading-model.md` and `docs/visual-criteria.md`.
- **Editing:** closing the editor after a conflict, after opening it on a file another program had changed, or after a save refused because the file was deleted showed in the File tab a text that was no longer on disk, until another file was selected. The tab now shows the version on disk that the window read last, or that the file no longer exists.
- **CI:** a push or pull request that only changes `README.md` or `CHANGELOG.md` no longer runs the checks, which take about 20 minutes because of the interface suite.
- **README in English:** the README is now entirely in English, with a section on the hygiene routine with the CLI (audit, gate, comparison, `freeze` and inventory). The installation now mentions `git` and the clone. The removal first stops the background server, checking the process. The update and the warning about `protected-paths.txt` were added too.
- **Editing:** on a file system that immediately reuses the number of a freed inode, such as ext4, an editing temporary deleted by another program and recreated with the same name before the swap was taken for the save's own temporary file. The response said nothing had been saved, and the cleanup deleted the other program's file. The save now keeps the temporary open until the end: the response is that the result could not be confirmed, and the other program's file stays.

## 1.0.0 — first public release

2026-11-24

A local app that reads a project's agent context files (`AGENTS.md`, `CLAUDE.md`, memory, skills, subagents and the documents they point to) and shows how they reference each other, with the file, line and excerpt of each explicit reference. It has two verticals, inspection and creation, and the tools around them:

- **Inspection:** tree, search, the Structure of each folder and the map of a file, with the incoming and outgoing references and the evidence for each; up to 12 projects open together, with parent, child and level; the shortest path between two files (Trace), in the direction of the references or in both. Reading is deterministic, read-only and works offline.
- **Map of a folder:** the folder's items in columns, with the references summed between them, what leaves the folder and what arrives from outside.
- **Audit:** missing or ambiguous references, or ones that exist only above the opened directory, absences that cannot be asserted, manifests that are invalid or diverge from the links, scan limits and documents with no path from the entry points; structural signals (cycles, repetitions, many outgoing links) kept apart. An observation can be marked as expected, and the scope declaration in `agent-architecture.json` says what belongs to the runtime.
- **Changes:** what changed on disk since a baseline scan, by file, relation and observation, with the baseline saved across restarts.
- **Document editing:** off by default and turned on per project, it fixes an existing Markdown document in the inspector, with the conflict checked by the disk hash and undo of the last save.
- **Creation (New architecture):** a new directory, Markdown only, with `AGENTS.md`, `CLAUDE.md` and one file per primitive, connected by links, reviewed before writing and overwriting nothing.
- **CLI `aae`,** contract v3 (`audit` and `schema` reports v2, the others v1), in JSON and with stable exit codes: `schema`, `audit`, `compare-audit`, `freeze`, `inventory` and `protected`. No command writes into the roots it reads.
- **Protected paths** (`AAE_PROTECTED_PATHS` and `protected-paths.txt` in the state directory) block, inside them, creation, the app's state, editing and the CLI's document snapshot.
- **Local server:** listens only on `127.0.0.1`, serves only programs of the same system user, checked against the kernel's socket table on every connection, and requires a session token on the API routes; the launcher only reuses a server run by the same user. What this covers and what it does not is in [SECURITY.md](SECURITY.md).
- **Interface** in English, with the Portuguese pack in the **More** menu; dark theme by default and light as an option.
- **Installation** per user, Linux only, with the system's Python 3.10+; Node 22.12+ only for the build. The window opens in Chromium in app mode (or in the default browser, if it is missing).
