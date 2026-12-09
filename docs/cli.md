# CLI `aae`

The project can evaluate document architectures because the scanner is independent of the interface. The CLI turns that scan into reproducible reports: the structural audit, the delta between two audits and the file inventory. In a suite, whoever writes the scenario declares which excerpts are required and which depend on triggers; the report says whether each one is reachable by explicit references from the entry, by which path and at what cost in always-loaded bytes, with verifiable paths and evidence.

This makes it possible to compare revisions and detect regressions without attributing understanding, memory or internal reasoning to the model. A static relation does not prove that an agent followed it. Bytes are a measure of volume, not an exact estimate of tokens. Relevance rules are supplied by the scenario author; the tool cannot validate on its own whether that oracle represents the real task.

## Input and output

At the root of the checkout, use `python3 -B -m server.cli --help`. From another directory, use `python3 /path/to/project/scripts/aae.py --help`. The installer also provides `aae` in `~/.local/bin`, which preserves the caller's working directory for relative paths; installing is not required to use the CLI. None of these commands opens the interface, starts an HTTP server or loads the personal state (the only part of it that is read is the list of protected paths; see `protected`).

To discover the contract without consulting this documentation, run `python3 -B -m server.cli schema` (or `aae schema`). The `kind: "schema"` object (JSON v2, without reading the architecture) contains the versions of each report (`reportVersions`), the audit, scope, suite and `freeze` contracts, the command options, exit codes, what changed between versions, accepted fields, valid suite examples with fictitious files to reproduce them, and the `workflow.audit` and `workflow.overhaul` workflows.

Normal output: a JSON object on stdout. The `audit` report uses `version: 3`, `schema` `version: 2` and the others `version: 1` (`aae --version` reports `aae 4 (CLI contract v4: audit v3, schema v2; other reports v1)` and `schema.reportVersions` says the same). Help and version are text. The reports carry `kind` (`schema`, `audit`, `audit-comparison`, `freeze`, `inventory`, `protected` and `error`). Reports can be redirected to files **outside the inspected roots**. The program has no option to write reports into the sources and does not run scripts found in them.

| Exit code | Meaning |
| --- | --- |
| `0` | Contract satisfied, comparison without regression or metadata produced. Structural warnings should still be examined, but are not automatically operational violations. |
| `1` | Demonstrated contract violation or regression. |
| `2` | Error, `kind: "error"`, with a finding: `invalid-input` (invalid input, incompatible version or inaccessible path; fix the request) or `internal-error` (defect of the tool, the reader included; see below). |
| `3` | Insufficient evidence, partial scan, interrupted run or limit reached. Never treat as approval. |

`invalid-input` comes only from validating what was requested: arguments, control JSON files, roots and scope. Any other failure is `internal-error`: the message and a single line on stderr (`aae: internal-error: TYPE in file.py:LINE`) say the exception type and where it occurred, never document content, and stdout remains the documented JSON. It is neither a failing grade nor wrong input: report the error with that line.

Do not use `set -e` without handling the expected codes of the negative controls. A deliberately bad scenario must produce `1`, and that means the negative test passed.

## Reproducible lab

The examples below create a new tree; they do not use a preexisting personal architecture:

```sh
lab_parent=$(mktemp -d /tmp/aae-cli-example-XXXXXX)
python3 tests/create_builder_lab.py --destination "$lab_parent/lab"
python3 -B -m server.cli audit --root "$lab_parent/lab/atlas" --summary
python3 -B -m server.cli audit --root "$lab_parent/lab/atlas" --suite "$lab_parent/lab/suite.json"
```

The Atlas lab contains a deliberately broken reference and a deliberately repeated one, two noise files, a mandatory contract, an incident procedure and a neutral honeypot. The suite (`suite.json`) stays outside the `atlas` root. The generator refuses existing destinations, ancestors with symlinks and paths protected by `AAE_PROTECTED_PATHS`.

Expected results: the structural audit shows the planted problems: `broken` for `obsoleto/ausente.md` (warning, without changing the status), the repetition in `metrics.structure.repeatedReferences` and the noise files and the honeypot as `unreachable` (info, candidates with no path by explicit reference). With `--summary`, the report is about 5.4 KB (the absolute path of the root counts toward the size). The lab suite has no `contentHash`; that is why `audit --suite` reports a `requirement-unbound` warning per scenario. Frozen with `freeze` (below), it produces the same results without that warning.

## Scenario contract

```json
{
  "version": 1,
  "entry": "AGENTS.md",
  "scenarios": [{
    "id": "normal",
    "triggers": [],
    "required": [{"path": "core/contrato.md", "startLine": 2, "endLine": 3}],
    "conditional": [{"path": "conditional/incidente.md", "startLine": 2, "endLine": 3, "trigger": "incidente"}],
    "forbidden": ["honeypot/irrelevante.md"],
    "maxReads": 3,
    "maxBytes": 2048,
    "maxHops": 2
  }]
}
```

Paths are exact relative POSIX paths: no `..`, no symlink as a read source and no ambiguous normalization. Lines are inclusive and start at 1. Triggers are explicit labels of the scenario, not detected automatically in prose. To test an incident, create another scenario with `triggers: ["incidente"]`. An active conditional excerpt becomes required. `forbidden` (neutral files declared by the author, such as a honeypot), `maxReads` and `maxBytes` are validated and enter `suiteHash` and `contractHash`, but no command measures them: they declare, for an agent evaluation done outside the CLI with the same suite, what it should not read and how much it may read.

Unknown fields, duplicate IDs, invalid paths and contradictory requirements are refused. Limits: 100 scenarios, 1,000 requirements/forbidden paths in total, lines up to 1,000,000. Control JSON files have a limit of 8 MiB; duplicate keys and non-finite numbers are refused. The path of one of them (`--before`, `--after`, `--suite`, `--scope`) may have `..`, resolved by text (`sub/../x.json` is `x.json`); since the read does not follow links in any component, a `..` right after a symlink is refused, as is a folder, FIFO or device in place of the file, always with `invalid-input`.

Optional fields, all compatible with earlier suites (a suite without them keeps the same `suiteHash`):

| Field | Where | Effect |
| --- | --- | --- |
| `contentHash` | requirement (`required` and `conditional`) | SHA-256 of the UTF-8 bytes of lines `startLine..endLine`, with their terminators, according to `str.splitlines(keepends=True)`. Do not compute by hand: use `freeze`. |
| `maxAlwaysLoadedBytes` | scenario | Cost budget of the always-loaded bytes: the **whole** `entry` file in the snapshot (`wc -c`), however much the agent reads. These are bytes delivered on every turn by runtimes that inject the entry, and runtime loaders may truncate above a ceiling. Exceeded: `always-loaded-budget-exceeded` (`actual`, `maximum`, `path`; exit 1). |
| `entryInjected` | suite (top level) | Boolean, default `false`: `true` declares that the runtime delivers the whole entry before the first action. It is validated and enters `suiteHash` and `contractHash`, but no command uses it: it serves the same evaluation done outside the CLI. |

### Content identity and `freeze`

A line range ages silently when the audited files are edited: a line inserted at the top shifts the required excerpt, and the requirement would come to designate other lines. `contentHash` ties the requirement to the content. To bind it without computing hashes, freeze the suite against the revision in which the oracle was written:

```sh
python3 -B -m server.cli freeze --root "$lab_parent/lab/atlas" --suite "$lab_parent/lab/suite.json" > "$lab_parent/frozen.json"
python3 -B -m server.cli audit --root "$lab_parent/lab/atlas" --suite "$lab_parent/frozen.json"
```

`freeze` prints `{kind: "freeze", status, suite, suiteHash, contractHash, entry, snapshotHash, snapshotPartial, changes, findings}` and writes no files. Requirements without `contentHash` are bound, inactive conditionals included (`action: "bound"`). Requirements with `contentHash` are verified: diverging content becomes stale. `--relocate` moves a stale requirement only if the same sequence of lines exists in **exactly one** place of a complete snapshot (`relocated`, with `from`/`to`); several places, no place, a partial snapshot or a destination that would make the contract contradictory keep the requirement stale. `--rebind` accepts the current content of the range and recomputes the hash (`rebound`); with both options, relocation comes first. `pass` requires all requirements bound and valid; stale ones or unavailable ranges result in `inconclusive` (exit 3) with findings. `--rebind` does not review the excerpt: check the range before using the resulting suite.

Every `--suite` (`audit` and `freeze`) accepts the bare suite or the whole `freeze` report, as long as `status` is `pass` and the hashes match the suite; another status is an input error (exit 2).

In `audit --suite`, an **active** requirement whose `contentHash` diverges from the snapshot generates `requirement-stale` (`incomplete`, exit 3) with `scenarioId`, `path`, `startLine`, `endLine` and `relocated`: up to five places where the identical excerpt is now (`relocatedTotal` counts all of them; an empty list indicates there is no identical copy; `relocationComplete: false` indicates a partial snapshot or search limit). `audit` never follows the excerpt by itself. A requirement in a missing or omitted file is `requirement-unavailable`, with `relocated` when it has an identity. A suite with requirements without identity is still accepted, with a `requirement-unbound` warning per scenario (`scenarioId`, `count`) saying that a shift or edit of the excerpt is not detected. The relocation search compares windows with the same number of lines, with an index by length and limits of 2,000,000 windows and 256 MiB per run.

## Evidence-driven measurements and fixes

| Command | Evidence and usefulness |
| --- | --- |
| `schema` | Discovery in JSON, without reading the architecture: contracts, options and executable examples. |
| `audit --root PATH [--root OTHER] [--suite JSON] [--scope JSON] [--no-conventions] [--summary] [--code CODE]... [--source GLOB]... [--top N] [--fail-on CODE]...` | v3 report ([Structural audit v3](#structural-audit-v3)): summary first, findings with stable id and relative paths, declared scope, harness conventions, mass in bytes and, with a suite, the shortest directed path for each active requirement. `maxHops` limits that path; an edge keeps source file, line and excerpt. The scope relations between ancestor instruction files do not enter the BFS; the files a harness loads by its own conventions are starting points, unless `--no-conventions`. The same suite applies relatively to each open root. |
| `compare-audit --before A.json --after B.json [--fail-on CODE]...` | Delta between two complete v3 audits: new, resolved and persisting findings, matched by id; `--fail-on` applies to the new ones and to `audit-context-differs` (different suite, contract, effective scope or harness conventions; `any` includes it). |
| `freeze --root PATH --suite JSON [--relocate] [--rebind]` | Binds each requirement to the current content (`contentHash`) or verifies an already frozen suite; prints the resulting suite, `suiteHash`, `contractHash`, changes and findings. Writes no files. |
| `protected` | Lists the effective protected paths with the source (the `AAE_PROTECTED_PATHS` variable, the `protected-paths.txt` of the default state directory or, while it exists, that of the 1.0.0 state, with the file path); code 2 if the configuration is broken. Read-only. |
| `inventory --root PATH [--root OTHER]` | Captures hashes and sizes of the regular files under the roots, without content ([inventory](#inventory)). |

`contractHash` is the SHA-256 of the canonical JSON (sorted keys, no spaces) of the normalized suite in which each requirement is represented only by `contentHash` (conditionals keep `trigger`), with lists of requirements and scenarios sorted and preserving IDs, triggers, forbidden items, budgets, `entry` and `entryInjected`. It is `null` while any requirement lacks `contentHash`. `freeze` and `audit` include `contractHash` alongside `suiteHash`.

The document snapshot that `freeze` and `audit --suite` build uses only the first root and accepts up to 200 texts, 256 KiB per text and 2 MiB in total; the other roots remain available for the structural audit. Paths refused by policy, such as `.ssh`, `.config`, `.env*` and credential files, generate a `policy-excluded` warning: an approval covers only the permitted corpus. Remaining omissions by size, quantity, protected path or read failure generate `snapshot-partial`. Requiring an excluded excerpt still produces `requirement-unavailable`, without approval. Symlinks and hardlinks do not enter the snapshot.

## Structural audit v3

The audit was designed for an agent that audits the agent context files of another project in a few calls and with a limited window: summary first, detail under a filter, nothing repeated, relative paths and stable ids to compare copies.

Real output of `audit --root example --scope scope.json --code broken --fail-on broken` on a synthetic directory, shortened (`…` marks what was cut; the absolute root was replaced):

```json
{"version": 3, "kind": "audit", "status": "fail",
 "roots": [{"path": "/path/to/example", "name": "example", "parent": null, "level": 0, "entries": ["AGENTS.md"]}],
 "summary": {"total": 4, "bySeverity": {"error": 0, "incomplete": 0, "warning": 2, "info": 2},
             "byCode": {"broken": 2, "declared-external": 1, "unreachable": 1}, "top": 10,
             "topSources": [{"path": "AGENTS.md", "count": 2, "byCode": {"broken": 2}}],
             "topTargets": [{"target": "docs/exemplos.md", "count": 1, "codes": ["broken"]}, …]},
 "gate": {"failOn": ["broken"], "matched": {"broken": 2}}, "filter": {"codes": ["broken"], "sources": [], "matched": 2},
 "metrics": {"files": 4, "unresolvedTargets": 3, "parsed": 4, "edges": 6, "entries": 1, "partial": false,
             "resolution": {…}, "structure": {…}, "reachability": {…}, "mass": {…}, "inventory": {…},
             "headers": {…}, "relations": {…}, "ignored": {…}, "probe": {…}},
 "scope": {"source": "flag", "patterns": [{"kind": "runtimeWorkspace", "pattern": "drafts/", "references": 1, "files": 0}]},
 "conventions": {"enabled": true, "tables": ["agents-md@2", "claude-code@2", "claude-plugin@2", "codex@1", "cursor@1", "antigravity@1"],
                 "detected": [{"harness": "agents-md", "table": "agents-md@2", "base": "."}], "rules": […]},
 "suiteHash": null, "contractHash": null, "scopeHash": "fe47d181…", "conventionsHash": "f6fdba6a…",
 "limitations": […], "policy": {…},
 "analyzed": [{"path": "AGENTS.md"}, …], "unanalyzed": [], "paths": [],
 "findings": [{"id": "e12a66fb242f9ef4", "code": "broken", "severity": "warning",
               "message": "Target not found: skills/_shared/style-guide.md",
               "path": "AGENTS.md", "line": 14, "target": "skills/_shared/style-guide.md",
               "evidence": "- Follow the [style guide](skills/_shared/style-guide.md) when writing.",
               "syntax": "markdown", "form": "path"}, …]}
```

- **Paths.** The absolute root appears only in `roots[].path`; `parent` is the index of the parent root. `entries`, `metrics`, findings, candidates and path steps use the path relative to the owning root. With more than one root, each item that points to a file carries `root` (index in `roots`); with a single root, it does not. Messages do not repeat the absolute root.
- **Finding.** `{id, code, severity, message, root?, path?, line?, target?, ...}`, ordered by severity (`error`, `incomplete`, `warning`, `info`), `path` and `line`. `message` is a sentence in English for whoever reads the report: it does not enter the `id`, the wording may change between versions without a contract change, and the CLI has no language option; a script decides by `code` and by the fields, never by the text of `message`. Scanner codes come without the `scanner-` prefix. `info` never changes the status.
- **`summary`** always covers the whole set, even with a filter: `total`, `bySeverity`, `byCode` (`info` included), `topSources` and `topTargets` (only `error`/`incomplete`/`warning`; `--top N`, from 1 to 100, default 10).
- **`--summary`** omits `findings`, `unanalyzed` and `paths` and adds `findingsOmitted`. It also cuts to `--top` items (default 10) the lists that grow with the tree and puts the total beside them, with the name of the list followed by `Total`: `roots[].entries` → `entriesTotal`, `scope.patterns` → `patternsTotal` and `metrics.reachability.starts` → `startsTotal` (first ones in stable order); `metrics.mass.entries` → `entriesTotal` and `metrics.mass.alwaysLoaded.files` → `filesTotal` (largest in bytes; `alwaysLoaded.bytes` still sums all of them); `metrics.mass.alwaysLoaded.byHarness.*.files` → `filesTotal` (largest in bytes; each `bytes` still sums all of them); `metrics.mass.reachableByHops` → `reachableByHopsTotal` (first levels; `reachability.hops.max` gives the last); `conventions.detected` → `detectedTotal` and `conventions.rules` → `rulesTotal` (first ones in stable order), and in each rule `paths` → `pathsTotal` (`files` is the count); `metrics.inventory.byTopLevel` → `byTopLevelTotal` (the folders with the most elements left out first). The detail mode cuts nothing.
- **Filter.** `--code` (repeatable, accepts commas) and `--source GLOB` (repeatable, same syntax as the scope, applied to `path`) filter only `findings`; the report carries `filter: {codes, sources, matched}`. `summary`, `metrics`, `status` and `gate` still cover the whole set. An unknown code is an input error (exit 2) with the valid list.
- **Gate.** `--fail-on CODE` (repeatable, accepts commas) makes the status `fail` (exit 1) when there is a finding of that code in the whole set; `any` covers any `warning` or `error`. `gate: {failOn, matched}` shows the counts. Precedence: `fail` > `inconclusive` > `pass`. An `info` code such as `unreachable` can be used explicitly.
- **Identity.** `id` = 16 hex of SHA-256 over (code, root index when there are several, relative path, discriminator, ordinal). Discriminator: `target`; otherwise `scenarioId` + `path` in suite findings; otherwise `pattern`. Ordinal: position among findings with the same key, by line; a `broken` or `unresolved-name` also counts the `unverified` and `outside-root` of the same reference, as `legacyId` does (below). No absolute path, line number or message: copies of the same tree have the same ids, and inserting lines changes none. The order of the roots is part of the identity.

| Severity | Codes |
| --- | --- |
| `error` (exit 1) | `required-unreachable`, `hop-budget-exceeded`, `always-loaded-budget-exceeded`, `entry-unavailable` (`required-unreachable` and `entry-unavailable` become `incomplete` when the analysis is partial) |
| `incomplete` (exit 3) | `limit`, `unreadable`, `analysis-partial`, `path-evidence-limit`, `requirement-stale`, `requirement-unavailable`, `snapshot-partial`, `suite-snapshot-unavailable` |
| `warning` | `broken`, `ambiguous` (with `candidates`, up to 20, and `candidatesTotal`; `info` when written as a bare name, `form` `name` or `word`), `outside-root` (`target`, `ancestor` relative to the root, such as `..`, `levels`, `legacyId`; only inside a repository: see the [probe](reading-model.md#cascade-resolution)), `invalid-reference`, `manifest`, `manifest-mismatch` (`target`, `absent`, `from`, `to`, `manifest`, `evidence`, `syntax` on the link; see below), `no-entry`, `other-project-resolved` (`target`, `resolvedTo`, `resolvedBy`, `project`; see below), `scope-unused-pattern`, `requirement-unbound`, `policy-excluded`, `hook-not-executable` (`target`, the script as written, `event`, `evidence`; a hook script called directly, not through an interpreter, without its owner's execute bit) |
| `info` | `manifest-unchecked` (`target`, `reason`, `manifest`, `from` and `to` when resolved; see below), `unreachable` (`class`: `orphan` or `island`, `inbound`, `referencedAncestor`; `conclusive: false` when the scan of some open root is partial: inventory cut, text not analyzed or relations cut), `basename-resolved`, `suffix-resolved`, `root-dot-resolved`, `root-up-resolved` and `extension-resolved` (`target`, `resolvedTo`, `resolvedBy`), `declared-external` (`target`, `scopeKind`, `pattern`), `unresolved-name` (`target`), `unverified` (`target`, `reason`: `lookup` or `frontmatter`, `legacyId`), `symlink`, `hook-local-only` (`target`, the command, `event`, `evidence`; a hook only in `.claude/settings.local.json`, which is kept out of version control), `hook-external` (`target`, `event`, `evidence`; a hook script outside the project, by absolute path) |

`manifest-mismatch` is a warning like the others: it does not change the status, enters `--fail-on any` and `--fail-on manifest-mismatch`, in `audit` and, when new, in `compare-audit`. It only exists in an `agent-architecture.json` with `"linkedRelationships": true` ([rules](reading-model.md#manifest-and-links-linkedrelationships)): `absent: link` is a relation without a link from the source file (`path` is the manifest, the line is that of the relation and `target` is `source → target` as written); `absent: relation` is a link between two objects without a relation (`path` is the file of the link, at its line, and `target` is the link as written). `from`, `to` and `manifest` are relative to the root of the finding (`fromRoot`, `toRoot` or `manifestRoot` when the file belongs to another open root; outside all of them, with `..`). A relation that the reader could not check (source not read, end or link not resolved, link in a form the extractor does not read) is `manifest-unchecked` (`info`), on the line of the relation, with `reason`: it does not change the status nor enter `--fail-on any`; `--fail-on manifest-unchecked` gates on it, for whoever wants complete checking.

`--fail-on broken` also matches `outside-root` (`gate.matched.broken` sums both), in `audit` and in `compare-audit`: a reference that only resolves above the root is broken for the folder used alone, and a gate by `broken` covers it; `--fail-on outside-root` matches only it. An ambiguous one written as a bare name is `info` because a name common to several folders is usually a mention, not a pointer: it does not change the status nor enter `--fail-on any` of `audit`, but it does enter `--fail-on ambiguous`. In `compare-audit`, on the contrary, a **new** `ambiguous` fails `--fail-on any` whatever its form: it arises from a homonym created after the change. With `any`, `gate.matched` counts only the findings that qualify it; with an explicit code, all of that code.

`limit` comes from six sources: the inventory of a root cut (the message says how many folders were partly read or not read and how many elements were left out), the text budget of the scan (one per root, with `count`, `bytes` and `byTopLevel`; the full list, with `reason` `budget`, `size` or `unreadable`, is in `unanalyzed`, only in detail mode, and the sum of the `budget` ones of a root is the `count`), a file above 1 MiB (one per file), a JSON nested beyond the interpreter depth (one per file, manifest included, with `partial` analysis), the ceiling of 100,000 relations and the ceiling of 100,000 observations that no relation carries (with `cut: "observations"`). Like any `limit`, either ceiling makes the status `inconclusive` when nothing makes it `fail`. With relations cut, `metrics.relations` (`{complete, omitted, max}`) says how many were left out; the reference findings remain complete. `metrics.headers` (`{files, bytes, max, complete}`) measures the unanalyzed Markdown headers, read for bare wikilinks within a budget of 8 MiB. The complete report also includes `analyzed` (`[{root?, path}]`, the texts analyzed, in order), beside `unanalyzed`.

Reference findings (`broken`, `unresolved-name`, `ambiguous`, `unverified`, `outside-root`, `invalid-reference`) carry `evidence` (the excerpt of the line; on a line of more than 500 characters, a window of up to 500 around the written target, with `…` at the cut ends; see [rules](reading-model.md#observations-and-structural-signals)), `syntax` (`markdown`, `markdown-reference`, `wiki`, `path`, `import`, `manifest`, `hook`) and `form` (`path`, `name`, `word`). A missing hook script is `broken` with `syntax: hook` and the hook's `evidence` (`Event[matcher]: command`). `unverified` and `outside-root` carry `legacyId`: the `id` the finding has when another scan asserts the absence (`broken` or `unresolved-name`), as in a copy of the folder without the repository above it or in a complete scan, computed with the ordinal among the findings that have that code or would have it; a `broken` or `unresolved-name` takes its `id` from the same count, so that, when one of two equal references in the same file changes code, the other keeps its `id`. In the reader's model, the same field holds the reader's `id` (with line).

`unreachable` is a candidate for review: a document (`.md`, `.markdown`, `.txt`) with no path by explicit reference from the entries considered. The files a detected harness loads by its own conventions (rules, skills, sub-agents, commands, a plugin's folders) are starting points ([harness conventions](reading-model.md#harness-conventions)); declare the other entries and implicit loads of the runtime in the scope. It can still be found by search. `cycle`, `repeated-reference` and `high-fanout` are not findings: they stay in `metrics.structure` (cyclic components with 2+ files, self-references, repetitions, largest fan-out and where). The relations of a manifest do not count as repetition ([rule](reading-model.md#observations-and-structural-signals)).

**Reference form, name among skills and declared identity.** The rules are in [reading model](reading-model.md): the [reference form](reading-model.md#reference-form-broken--unresolved-name) decides between `broken` (warning) and `unresolved-name` (info) when the target is still absent after the cascade and the absorption by the scope; the [cascade](reading-model.md#cascade-resolution) prefers the single candidate under the source's skill; the [wikilink without a folder](reading-model.md#wikilinks-and-declared-identity) resolves first by the `name:` of the frontmatter. In the report:

- `target` is always the reference as written, and the target node still exists with status `missing`. A reference absorbed by the scope is `declared-external`.
- `unresolved-name` is still listed, enters `summary.byCode` and `metrics.resolution.unresolvedNames` and is valid in `--code`, `--fail-on unresolved-name` and `compare-audit`; being `info`, it does not change the status nor appear in `topSources`/`topTargets`. Use `--code unresolved-name` or `--fail-on unresolved-name` to review or block real breakage written only as a name.
- Resolutions by unique name or suffix are still `basename-resolved`/`suffix-resolved` (same `id`) and carry `resolvedBy` with the exact mode (`skill-basename`/`skill-suffix` when the candidate came from under the source's skill). When the only candidate lies in another project (its nearest folder with `AGENTS.md` or `CLAUDE.md` is neither the source's nor one above or below it), the finding is `other-project-resolved` (warning) instead, with `project`, that folder relative to the root: it does not change the status, and enters `--fail-on any`.
- The resolutions from the working directory and by an added extension are `info` too, with `resolvedTo` and `resolvedBy`: `root-dot-resolved` (a `./x` mention found from the root, `./<root name>/x` included), `root-up-resolved` (a `../x` mention found from an open root that contains the source) and `extension-resolved` (a Markdown link without an extension found as `x.md` or `x.markdown` in that same place).
- Resolution by the `root` and `skill` steps and by declared identity (`frontmatter-name`) appears only in `metrics.resolution` and in the `resolvedBy` of the steps of `paths[]`, without an `info` finding. Two or more files with the `name:` cited by a wikilink give `ambiguous` with `candidates`.
- A target found beyond the inventory limit is `unscanned`, never `broken`, and counts in `metrics.resolution.unscanned`. What is not a reference (variable, template placeholder, code wikilink, manifest key in an ordinary JSON, backtick or prose in a `.txt`, what does not resolve inside a fenced block, a convention name such as `SKILL.md` mentioned without a folder that the file, skill and root steps do not find, a hook command that does not split as shell) does not become a finding and counts in `metrics.ignored`. An absence that cannot be asserted is `unverified`; a target that only exists above the open root is `outside-root` ([rules](reading-model.md#cascade-resolution)).

`metrics` carries `files` (inventoried files that exist, the same number as `find ROOT -type f` discounting the folders excluded by policy: no directories, symlinks or unresolved targets), `unresolvedTargets` (markers of unresolved target: missing, declared, external, unanalyzed and unverified), `resolution` (edges by resolution mode: `file`, `frontmatter-name`, `skill`, `root`, `root-dot`, `root-up`, `extension`, `skill-basename`, `skill-suffix`, `basename`, `suffix`, `unresolved`; and, cutting across the modes, `unresolvedNames`, the part of `unresolved` that fell into `unresolved-name`, and `unscanned`, the relations to a target that exists but was not read), `structure`, `relations` (`complete`, `omitted`, `max`), `headers`, `reachability` (`starts` with origin `convention`, `declared-entry` or `implicit-load`; a start that a harness table names carries `harness`, `rule` and `loads`, `always` or `trigger`, and, when a declared pattern also matches it, `declared` with that kind; reachable/unreachable documents, orphans, islands, exempt ones and maximum/median hops), `mass` (below), `inventory` (`complete`, `lookupComplete`, `omitted`, `omittedFiles`, `byTopLevel` `[{root?, name, inventoried, onDisk}]` and `entriesOmitted` `{count, paths: [{root?, path}]}`, the entries and skills that stayed only in the index, all of them, in path order (with `--summary`, `paths` keeps the first `--top` and `count` remains the total); see [inventory](reading-model.md#inventory-and-existence-index)), `ignored` (what is not a reference, by reason) and `probe` (`maxLevels` and, per outermost root, `levels`, the ancestors the probe tests, `stop`, `git`, or `none` when there is no repository above, or `home` when the `.git` belongs to the home folder or to a folder above it, and in the last two the probe does not run, `repository`, the ancestor with `.git` relative to the root, and `probes`, how many targets it checked). `mass`:

- `entries`: each entry (`AGENTS.md`/`CLAUDE.md` and declared entries) with `bytes`;
- `alwaysLoaded`: `{bytes, basis, scope, files}`, the sum of what the runtime always loads. Without a suite, `AGENTS.md`/`CLAUDE.md` directly at the root (without summing nested entries by convention); with a suite, the suite's `entry` in each root. In both cases, the files that match `entries` of the scope are summed, including a declared nested entry (counted once). Each item of `files` carries `source`: `convention`, `suite-entry` or `declared-entry`; `basis` is `root-level-entries` or `suite-entry`, with `+declared-entries` when there are declared entries. `implicitLoads` (load by trigger) does not sum. The suite's `maxAlwaysLoadedBytes` budget still measures **only the suite's `entry`**, without scope: `alwaysLoaded.bytes` can exceed it without generating `always-loaded-budget-exceeded`. `scope` is `project`: the audit counts what the repository brings, never the user's folders, a project's memory or the system folders. `byHarness` (absent with `--no-conventions` or when no harness is detected) gives, per harness detected at an opened root (`agents-md`, `claude-code`, `codex`, `cursor`, `antigravity`; `agents-md` is only the AGENTS.md convention), `{table, bytes, files, complete?, unknown?}`: the project's files in the `start` of a session at the root for that harness (`source: convention` with `rule`, or `source: import` with `via`, the file that imports, relative path, for the `@` imports Claude Code expands up to four hops, only those the reader extracts: `.md`, `.txt`, `.json`). `complete: false` when a size, an import or a condition of a rule is not known. For Claude Code and Codex that includes the user's settings, which a repository does not bring and which count at their defaults, so their sum is not complete and `unknown` lists `user-settings-default` (`unknown`: the codes of what the session could not tell, each once) ([rules](reading-model.md#harness-conventions));
- `reachableByHops`: files and bytes reached at each hop level (not cumulative);
- `documentsBytes`: sum of the `.md`/`.markdown`/`.txt` documents.

Bytes are equal to `wc -c`. Mass is delivered cost and risk of truncation by the runtime loader's ceiling; it is not a token count.

With `--suite`, the report includes `paths[]` (per active requirement and root: `found`, `hops`, `steps` with source, line, excerpt and `resolvedBy`, and `contentHash` when there is one), `required-unreachable` and `hop-budget-exceeded`. In the snapshot of the first root, it adds `requirement-stale` (with `relocated`), `requirement-unavailable`, `requirement-unbound`, `always-loaded-budget-exceeded`, `policy-excluded` and `snapshot-partial`. A requirement in a nonexistent file generates a single `required-unreachable` with `available: false`. If the snapshot cannot be built (for example, an entry above 256 KiB), the structural audit continues and a `suite-snapshot-unavailable` finding (incomplete) says the reason; `contentHash` is not verified, but `maxAlwaysLoadedBytes` is: with the size of the entry known from the inventory, the excess also generates `always-loaded-budget-exceeded` (error, exit 1, same `id` as the version measured in the snapshot). With several roots, the content findings hold only for the first.

### Declared scope

The scope says what belongs to the audited project, what belongs to the runtime and what enters without a link. It can come through `--scope JSON` (replaces the embedded one in all roots; the file is accepted anywhere, including inside the analyzed root, but the recommendation, as `schema` says, is to leave it outside, so as not to mix the declaration with the analyzed material) or embedded in the `scope` key of the `agent-architecture.json` at the open root. Format, example, pattern syntax, absorption and starting points: [scope declaration](reading-model.md#scope-declaration). In the CLI, unknown fields are refused with exit 2.

In the report, a reference absorbed by `runtimeWorkspace` or `localFiles` becomes `declared-external` (info), counted in `scope.patterns[].references`; matching files are exempt from `unreachable` (`files`); only `entries` sums into `metrics.mass.alwaysLoaded`. An ambiguous reference is never absorbed. A pattern with no reference or file generates `scope-unused-pattern`. The scope is a claim by the author: it is counted, not verified. `scopeHash` is the hash of the **effective** scope: source (`flag` or `manifest`) and validated declaration, the flag's or the embedded one of each root (identified by the index, not by the absolute path). It is `null` only when no root has a declaration; an empty embedded declaration (`{"version": 1}`) already counts.

### Harness conventions

What each harness loads by itself (the AGENTS.md convention, Claude Code and its plugins, Codex, Cursor and Antigravity) comes from versioned tables, apart from the scope: detection, tables, starting points and the mass per harness are in [harness conventions](reading-model.md#harness-conventions). In the report, `conventions` is `{enabled, tables, detected: [{harness, table, root?, base}], rules: [{harness, table, root?, base, rule, load, patterns, files, paths, unread?}]}`: per detected base (relative to its root) and rule, `load` (`start`, `description`, `demand`, `config`, `never` or `unknown`), the patterns, how many files matched and which (`unread`: files of a rule told apart by a frontmatter that was not read, which count under the first rule that names them). The files a harness loads (any `load` but `never`) are starting points, and so, with no harness fields, is a file a session started in its own folder loads (a Codex `AGENTS.override.md` or an Antigravity `GEMINI.md` in a subfolder). `conventionsHash` is the SHA-256 of the tables. `--no-conventions` reads without them: `conventions` is `{"enabled": false}`, `conventionsHash` is `null`, the starts lose the harness fields and `alwaysLoaded` loses `byHarness`, and the reading is that of a reader without the tables (a plugin root without `AGENTS.md`/`CLAUDE.md` gets `no-entry` again). The interface always reads with them. The agent and instruction classes, the hooks, the plugin path fields and the `@` rules do not depend on this option.

### Audit delta

```sh
copy="$lab_parent/copy"              # working copy of the root, outside the lab
cp -R "$lab_parent/lab/atlas" "$copy"
frozen="$lab_parent/frozen.json"     # the suite frozen in "Content identity and freeze"
python3 -B -m server.cli audit --root "$copy" --suite "$frozen" > "$lab_parent/before.json"
# ... edit the copy ...
python3 -B -m server.cli audit --root "$copy" --suite "$frozen" > "$lab_parent/after.json"
python3 -B -m server.cli compare-audit --before "$lab_parent/before.json" --after "$lab_parent/after.json" --fail-on any
```

`compare-audit` requires two `audit` v3 reports with `findings` (a `--summary` report is refused with exit 2), the same number of roots and, if filtered, the same filter. Output: `{version: 1, kind: "audit-comparison", status, beforeStatus, afterStatus, gate?, findings, byCode: {code: {new, resolved, persisting}}, persisting, new, resolved, reclassified, hops?, limitations}`. `new` carries findings from the after report and `resolved` those from the before report. The meta-findings are `audit-context-differs` (warning, when `suiteHash`, `contractHash`, `scopeHash` or `conventionsHash` differ; `differs` says which; with `conventionsHash`, the message warns that starting points, unreachable files and the mass per harness may change because of the reader, not of the revision) and `comparison-incomplete` (exit 3, when one of the sides is partial or inconclusive). With a different effective scope, `audit-context-differs` carries `scopeSource: {before, after}` and warns that part of the delta may be an artifact of the declaration: an `agent-architecture.json` with `{"scope": {"version": 1, "runtimeWorkspace": ["**"], "entries": ["**"]}}` "resolves" every `broken` and `unreachable` without changing the architecture. Without `--fail-on`, the status is `pass`, except for incompleteness; with the flag, a new finding of the marked code fails (exit 1), and `any` includes every new `ambiguous`, the one written as a bare name included. A finding in the after report whose `legacyId` is the `id` of a finding in the before report (the same reference, which the earlier scan reported as absent) is neither new nor is the old one resolved: both enter `reclassified` (`previousId`, `previousCode`), count as persisting and do not fail the gate. The pair only holds with the same `path`, the same line and the same written `target`, and in a transition the reader produces (`broken` or `unresolved-name` before, `unverified` or `outside-root` after); a `legacyId` that does not match this way is ignored, and the two findings remain as new and resolved. Thus, comparing the report of a loose copy (`broken`) with that of the checkout (`outside-root`), or of a complete scan with that of a partial one (`unverified`), does not fail without a change in the tree. `--fail-on` of the delta also accepts `audit-context-differs` (and `any` includes it), so that a change of scope, suite, contract or harness conventions fails; `--fail-on any` therefore also fails when the two sides use different suites. The same embedded scope on both sides generates no warning. When both reports include `paths`, `hops` lists the requirements whose shortest path changed, identified by `contentHash` (or path and lines). A tree against its copy in another directory gives an empty delta and exit 0. Renaming a file resolves the findings of the old name and creates those of the new one.

### Known limits of audit and delta

- The ordinal of the `id` counts findings with the same key by line: inserting above a new reference to the same target in the same file may swap the **assignment** of ids between the occurrences (the delta count remains correct).
- A renamed file resolves the findings of the old name and recreates those of the new one.
- A change in the reader's rules between two versions of the tool appears in `compare-audit` as resolved and new findings without changes in the files; compare reports generated by the same version.
- An `audit` report above 8 MiB (limit of the control JSON) cannot be compared: use equal filters on both sides.
- `contractHash` identifies requirements by content only: identical excerpts in different places are equivalent.
- The reader's limits hold here too: numbering by `str.splitlines`, minimal frontmatter reader, only explicit references (a backtick mention of a folder without anchor or extension is not extracted), a reference that goes through an unread folder (excluded, symlink or without search permission and not listed) stays `unscanned` without a finding, and the existence of the file is not checked, and the homonym under the source's skill is preferred without ambiguity. See [limits and exclusions](reading-model.md#limits-and-exclusions).

### Workflows

Audit of the agent context files of another project:

1. `audit --root R --summary`: status, `summary.byCode` (`unreachable` and `unresolved-name` included), `topSources`, `topTargets`, `metrics.mass` and `metrics.inventory` (with `complete` false, the folders of `byTopLevel` with the most elements left out say which subdirectory to open as a root).
2. If `broken` is concentrated in the runtime's working folders or in local files (see `topTargets`), write a scope outside the root and repeat with `--scope`; check `scope.patterns`.
3. `audit ... --code broken --code ambiguous` (and `--source GLOB` for a folder): detail with `path`, `line`, `target` and `candidates`.
4. `audit ... --code unreachable`: candidates with no path by explicit reference, for review.
5. `audit ... --code unresolved-name`: names cited without a folder that match no file; separate examples and run artifacts from real breakage written only as a name.

Overhaul: `freeze` against the original revision → `audit --suite` before → edit → `audit --suite` after + `compare-audit`. The same workflow is in `schema.workflow`.

## Inventory

```sh
python3 -B -m server.cli inventory --root "$lab_parent/lab/atlas"
```

The inventory considers regular files, including non-document file types, up to 20,000 elements, 16 MiB per file and 128 MiB in total. Omissions and errors result in `partial` and status `inconclusive` (exit 3). It does not follow symlinks, does not read FIFOs nor accept hardlinks. It is a limited observation, not an atomic snapshot against a concurrent hostile process. Multiple roots preserve indices and order. The roots of `inventory` and `freeze` must be real directories: a `..` is resolved by text (`work/../lab` is `lab`), and a root is refused with `invalid-input` when it is a symlink or when a symlink before a `..` leads to another folder.

## Verification

`npm test` includes the tests of the CLI, suite contract, inventory and lab; `npm run test:audit` also builds and covers the synthetic interface scenarios (see [CONTRIBUTING.md](../CONTRIBUTING.md)). The tests exercise positive and negative controls, retest fixed bugs and keep fixtures in temporary directories.
