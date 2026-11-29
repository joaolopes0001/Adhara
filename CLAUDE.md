@AGENTS.md

## Claude Code

`AGENTS.md`, imported above, is the source of this repository's instructions for any agent. Only what is specific to Claude Code goes here; do not copy rules from there to here.

- **Permissions:** `.claude/settings.json` allows the project's checks, blocks editing `dist/` and asks for confirmation before push, remotes and the installer. Personal restrictions go in the `settings.local.json` of the same folder, which is not versioned.
- **Seeing the app work:** the `run-isolated` skill starts the server on a free port, with temporary state and HOME, without touching the personal installation.
