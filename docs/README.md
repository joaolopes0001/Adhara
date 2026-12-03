# Documentation

One source per subject. When behavior changes, update the document that owns the subject, not a copy.

| Document | Subject | Audience |
| --- | --- | --- |
| [README](../README.md) | What it is, how to install and run | newcomers |
| [User guide](user-guide.md) | Interface, state and removal | users |
| [Reading model](reading-model.md) | Extraction, resolution, scope, harness conventions, reachability, observations and limits (single source of the reader's rules) | users, contributors, agents |
| [CLI](cli.md) | Contracts, commands, reports and exit codes of the `aae` CLI | those who automate (scripts, CI, coding agents) |
| [SPECS](../SPECS.md) | Requirements and contracts of the product | contributors, agents |
| [Visual criteria](visual-criteria.md) | The interface's composition criteria: where each thing goes, in what form and how it changes | contributors, agents |
| [Architecture decisions](architecture.md) | Why the system is the way it is, by topic; path of a scan and pitfalls between modules | contributors, agents |
| [Contributing](../CONTRIBUTING.md) | Development, testing and evidence policy | contributors |
| [AGENTS.md](../AGENTS.md) | The project's rules for a contributor's coding agent ([what it is for](../README.md#develop-with-coding-agents)) | agents |
| [CLAUDE.md](../CLAUDE.md) | Imports AGENTS.md and adds what is specific to Claude Code (permissions, `run-isolated` skill) | agents |
| [Aurora lab](audit-lab.md) | Reproducible fictional filesystem with an independent oracle for the audit | contributors |
| [Security](../SECURITY.md) | How to report a vulnerability; what the local server blocks and what it does not | users, contributors |
| [Code of conduct](../CODE_OF_CONDUCT.md) | What is expected in issues and pull requests, and how to report a problem | contributors |
| [CHANGELOG](../CHANGELOG.md) | Changes by version, with date | everyone |

New test evidence goes in `test-results/`, outside version control ([policy](../CONTRIBUTING.md#evidence-and-data)).
