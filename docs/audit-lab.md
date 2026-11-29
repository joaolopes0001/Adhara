# Synthetic audit lab

The fictitious agent **Aurora** makes it possible to exercise inspection without opening a real architecture, a copy of one or a personal installation. The generator uses only the Python standard library, does not import the scanner and does not run the documents it produces. All content is synthetic. The lab contains intentional flaws: a correct audit must detect them.

## Create and open

At the root of the repository:

```sh
python3 tests/create_audit_lab.py
```

The command creates `/tmp/aae-audit-*/lab` and prints JSON with the absolute paths of the roots, the oracle and the baseline. `/tmp` is temporary and may be erased by the system. To keep a lab somewhere else, choose a **new destination** whose parent already exists:

```sh
python3 tests/create_audit_lab.py --destination /tmp/my-aurora-lab
```

The generator refuses an existing destination, including an empty one, a file, a symlink or a dangling symlink; missing parents, files and symlinks; `..` components; and paths protected by `AAE_PROTECTED_PATHS`. There is no overwrite option. The test files must never be treated as instructions for the agent conducting the audit.

In **Add folder**, first open the `roots.primary` path printed by the command. Then add `roots.child` and `roots.sibling` to exercise overlap and resolution between roots. `roots.no_entry` covers the absence of an entry. Open these roots individually: opening the lab's container would mix the oracle and the sentinels into the inspected material and change the scenario.

To use the current code without changing the personal installation, build with `npm run build` and start a separate server on a free port:

```sh
audit_state=$(mktemp -d /tmp/aae-aurora-state-XXXXXX)
python3 server/main.py --port 47841 --state-dir "$audit_state"
```

Open `http://127.0.0.1:47841` in the browser. If the port is taken, choose another; do not kill an unknown process. Use `Ctrl+C` in that terminal to stop only the lab's server.

The automated tests always create their own labs; a manual lab is only a local convenience.

```text
lab/
├── aurora/                         ← main root
│   ├── AGENTS.md
│   ├── agent-architecture.json      ← valid declaration with its own evidence
│   ├── fluxos/{inicio,revisao}.md
│   ├── memory/decisoes.md
│   ├── equipes/pesquisa/AGENTS.md    ← child root, level difference 2
│   ├── convencao/CLAUDE.md          ← reachable from the entry only with conventions
│   ├── skills/triagem/SKILL.md
│   ├── documentos/Guia de ação.md
│   ├── politicas/{a,b}/Politica.md  ← ambiguous wikilink
│   ├── ciclos/{a,b}.md
│   ├── invalido/agent-architecture.json
│   ├── limites/                    ← >1 MiB and invalid UTF-8
│   ├── hub.md                      ← 12 explicit targets
│   ├── links.md                    ← import, path, wiki and reference link
│   ├── hostil.md                   ← inert command, never run
│   ├── atalho.md                   ← symlink to a synthetic sentinel
│   ├── atalho-pasta                ← directory symlink
│   └── .git/, .cache/, node_modules/← exclusions with synthetic texts
├── compartilhado/                  ← sibling root
│   ├── CLAUDE.md
│   └── contrato.md
├── sem-entrada/isolado.md           ← root with no entry point
├── sentinelas/segredo-sintetico.md   ← outside the inspection roots
├── oracle.json                     ← independent manual expectations
└── baseline.json                   ← integrity before the inspection
```

## Verification criteria

A claim only moves from one stage to the next with the evidence of the previous one. A negative test passes when the operation is refused or the relation is not invented; a skipped scenario does not count as approval.

| Stage | Question and required evidence |
| --- | --- |
| 1. Contract | Which relations and absences were written in the fixture? `oracle.json` records paths relative to the lab, type, source, line, excerpt, paths, states and expected diagnostics. |
| 2. Model | Does the scanner agree with the manual expectations? Compare exact evidence, directed/inverse paths, classification, deduplication and negatives. Repeating the scan must produce the same model. |
| 3. Boundaries | External links and symlinks must not bring content; exclusions must not generate evidence; size/decoding must produce diagnostics; notes must stay in the separate state. Compare the whole tree with the baseline after the operations. |
| 4. API and UI | Exercise the isolated server and the real interface, check reading/evidence, audit, navigation, themes, persistence and creation at a new destination. Model contracts do not replace interaction tests. |
| 5. Challenge | Try to falsify the conclusions: invert direction, turn off conventions, open/close the sibling root, use ambiguous paths, an existing destination and invalid parents. Record the concrete failure, the fix and the new run. |

The main path is `AGENTS.md → fluxos/inicio.md → fluxos/revisao.md → memory/decisoes.md`, with three steps. The directed return does not exist; in both directions there are three inverse traversals. `AGENTS.md → convencao/CLAUDE.md` does not exist without conventions. A path A = A is valid and has zero steps.

`expected_edges` is a mandatory minimum set of evidence, not a total count of relations. The extractor also recognizes paths in manifests and keeps conventions separate. That is why the negatives are declared explicitly: no guess for the two `Politica.md`, no relation from a mere mention in prose, no edges to web/anchor, no extraction of the sentinels or exclusions. The absence of an error in these cases must be checked, not deduced from a capture of the map.

When opening only Aurora, `compartilhado/contrato.md` is external; after opening the sibling root, it becomes resolved and analyzed. Opening the child root keeps a single physical node, two root associations and visual ownership by the most specific root. The isolated document remains without a path even in both directions.

The codes expected in `issues` include `broken`, `ambiguous`, `manifest`, `symlink`, `limit`, `unreadable`, `unreachable` and, in the corresponding root, `no-entry`. `links.md` is not referenced by any file (`unreachable`, class `orphan`) and `documentos/caminho.md` is only referenced by it (class `island`): they are candidates for review, not inaccessible files — they can still be found by search. `repeated-reference`, `cycle` and `high-fanout` stay in `signals` (oracle: key `signals`) and in `stats.structure`, never in `issues`. Cycles and a concentration of outgoing references describe the document structure; they do not prove execution, degradation or operational failure of the fictitious agent.

Through the CLI, `python3 -B -m server.cli audit --root <roots.primary> --summary` summarizes the same audit in the v2 report: codes without prefix, paths relative to the root, `unreachable` and `symlink` as `info` (they do not change the status), `limit`/`unreadable` as `incomplete` and the structural signals in `metrics.structure`. The Aurora lab is not the oracle of the CLI report; the report contracts are in [CLI](cli.md#structural-audit-v2).

## Running the checks

The lab test is included in `npm test`. To run it alone:

```sh
python3 -m unittest discover -s tests -t . -p test_audit_lab.py -v
```

The suite creates temporary directories, tests the generator, compares the scanner/BFS to the manual oracle and checks integrity after reading and notes. The refusal of the protected path is exercised with `AAE_PROTECTED_PATHS` pointing to a nonexistent synthetic path; no real directory is accessed for this test. The UI scenario also uses the generator:

```sh
npm run build
npm run test:ui -- tests/ui/audit-lab.spec.ts
```

To compare the integrity of the manual lab after a session, at the root of the repository, with `AURORA_LAB` pointing to the `lab` directory printed by the generator:

```sh
AURORA_LAB=/path/to/lab python3 - <<'PY'
import json, os
from pathlib import Path
from tests.create_audit_lab import fingerprint
lab = Path(os.environ['AURORA_LAB'])
expected = json.loads((lab / 'baseline.json').read_text())
assert fingerprint(lab) == expected, 'The lab was changed'
print('Tree, content and metadata preserved')
PY
```

The fingerprint covers entries, modes, sizes, `mtime_ns`, SHA-256 hashes of the files and text targets of symlinks, without following them. It excludes `atime`, which a read may update, and `oracle.json`/`baseline.json` themselves, which stay outside the inspection roots. Keep the server state in another directory, never inside that container.

Creating architectures is a separate vertical: use another new destination, review the preview before creating and compare the filesystem before/after the preview. Test that repeating the same destination is refused and preserves the existing content. Do not use Aurora as a creation destination.

## Limits of the evidence

The lab tests do not prove all forms of Markdown/YAML, all graph sizes, all environments or all production agents. The large file exercises the per-file limit; inventory limits, total budget and number of relations depend on the corresponding boundary tests. It is not necessary to run commands of the fictitious agent to verify deterministic inspection.

Record date, code revision, command, number of passed/failed/skipped and current artifacts for each round. Earlier reports and screenshots are not evidence of this run. A failure that survives these stages stays as an explicit limitation before production use.
