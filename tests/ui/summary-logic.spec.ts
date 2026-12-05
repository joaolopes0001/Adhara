// The numbers of the Summary as pure functions (src/summary.ts): the scan, what each harness loads, the hooks
// and the references of a project. Each expectation below was worked out by hand from the fixture.
import { expect, test } from '@playwright/test';
import {
  everyProject,
  extensionOf,
  folderFacts,
  hookFacts,
  hookGroups,
  inventoryCut,
  loadedGroups,
  placeOf,
  referenceFacts,
  scanFacts,
} from '../../src/summary';
import type { FileNode, Issue, Model, Relation } from '../../src/types';

const node = (path: string, kind = 'file', extra: Partial<FileNode> = {}): FileNode => {
  const root = path.startsWith('/o') ? '/o' : '/r';
  return {
    id: path,
    path,
    name: path.split('/').at(-1)!,
    relative: path,
    kind,
    status: kind === 'unresolved' ? 'missing' : 'resolved',
    root,
    roots: [root],
    ...extra,
  };
};
let line = 0;
const edge = (
  source: string,
  target: string,
  kind = 'markdown',
  extra: Partial<Relation> = {},
): Relation => ({
  id: `${source}>${target}#${++line}`,
  source,
  target,
  kind,
  line,
  origin: source,
  raw: target,
  evidence: target,
  confidence: 'deterministic',
  resolvedBy: 'file',
  ...extra,
});
const issue = (code: string, extra: Partial<Issue>): Issue =>
  ({ id: `${code}#${++line}`, code, message: code, line: null, ...extra }) as Issue;

const rule = (harness: string, base: string, name: string, loads: string, files: string[]) => ({
  harness,
  table: `${harness}@1`,
  base,
  root: base,
  rule: name,
  loads,
  patterns: [],
  files,
});

const settings = '/r/.claude/settings.json';
const local = '/r/.claude/settings.local.json';

/**
 * Two open projects, `r` and `o`. In `r`: fourteen files listed (eight read, one of them JSON read in part; one past
 * the size limit; one that failed; four of other types), a symlink, a folder that failed to list, a missing
 * target, the files of Claude Code and AGENTS.md, three hooks. In `o`: two files and a settled missing target.
 */
function fixture(): Model {
  const nodes = [
    node('/r', 'directory'),
    node('/r/AGENTS.md', 'entry', { analysis: 'parsed', bytes: 100 }),
    node('/r/CLAUDE.md', 'entry', { analysis: 'parsed', bytes: 50 }),
    node('/r/a.md', 'file', { analysis: 'parsed', bytes: 10 }),
    node('/r/big.md', 'file', { analysis: 'skipped', skippedBy: 'size' }),
    node('/r/bad.md', 'file', { analysis: 'skipped', skippedBy: 'unreadable' }),
    node('/r/x.png'),
    node('/r/y.png'),
    node('/r/Makefile'),
    node('/r/c.json', 'file', { analysis: 'partial' }),
    node('/r/link.md', 'symlink'),
    node('/r/docs', 'directory'),
    node('/r/docs/d.md', 'file', { analysis: 'parsed' }),
    node('/r/.claude', 'directory'),
    node(settings, 'manifest', { analysis: 'parsed' }),
    node(local, 'manifest', { analysis: 'parsed' }),
    node('/r/.claude/hooks', 'directory'),
    node('/r/.claude/hooks/guard.sh'),
    node('/r/.claude/skills', 'directory'),
    node('/r/.claude/skills/s', 'directory'),
    node('/r/.claude/skills/s/SKILL.md', 'skill', { analysis: 'parsed' }),
    node('/r/missing.md', 'unresolved'),
    node('/r/.claude/hooks/missing.sh', 'unresolved'),
    node('/o', 'directory'),
    node('/o/AGENTS.md', 'entry', { analysis: 'parsed' }),
    node('/o/z.ts'),
    node('/o/gone.md', 'unresolved'),
  ];
  const edges = [
    edge('/r/AGENTS.md', '/r/a.md'),
    edge('/r/AGENTS.md', '/r/missing.md'),
    edge('/r/a.md', '/r/missing.md', 'path'),
    edge('/r/CLAUDE.md', '/r/AGENTS.md', 'import'),
    edge('/r', '/r/a.md', 'scope'),
    edge('/o/AGENTS.md', '/r/a.md'),
    edge('/o/AGENTS.md', '/o/gone.md'),
    edge(settings, '/r/.claude/hooks/missing.sh', 'hook', {
      line: 10,
      raw: '.claude/hooks/missing.sh',
      evidence: 'SessionStart: bash .claude/hooks/missing.sh',
    }),
    edge(settings, '/r/.claude/hooks/guard.sh', 'hook', {
      line: 4,
      raw: '$CLAUDE_PROJECT_DIR/.claude/hooks/guard.sh',
      evidence: 'PreToolUse[Bash]: $CLAUDE_PROJECT_DIR/.claude/hooks/guard.sh',
    }),
    // Evidence cut before the event: the observation of the hook says it.
    edge(local, '/r/.claude/hooks/guard.sh', 'hook', {
      line: 3,
      raw: '.claude/hooks/guard.sh',
      evidence: '…/.claude/hooks/guard.sh --with a very long list of arguments',
    }),
  ];
  const issues = [
    issue('broken', { node: settings, line: 10, target: '.claude/hooks/missing.sh' }),
    // Another observation on the same line, about another word of the command: not this hook's.
    issue('broken', { node: settings, line: 10, target: 'other.sh' }),
    issue('hook-not-executable', {
      node: settings,
      line: 4,
      target: '$CLAUDE_PROJECT_DIR/.claude/hooks/guard.sh',
      event: 'PreToolUse',
    }),
    issue('hook-local-only', { node: local, line: 3, target: 'bash guard.sh', event: 'Stop' }),
    issue('unreadable', { node: '/r/bad.md' }),
    issue('unreadable', { node: '/r/docs' }),
  ];

  return {
    roots: ['/r', '/o'].map((path) => ({
      path,
      name: path.slice(1),
      parent: null,
      level: 0,
      entries: [],
    })),
    nodes,
    edges,
    issues,
    savedCases: [],
    objects: [],
    signals: [],
    scope: { source: null, patterns: [] },
    notes: {},
    expected: {},
    restoreErrors: [],
    delta: null,
    editing: {},
    alwaysLoaded: {
      '/r': {
        'claude-code': {
          table: 'claude-code@1',
          files: [
            { node: '/r/CLAUDE.md', source: 'convention', rule: 'memory' },
            { node: '/r/AGENTS.md', source: 'import', via: '/r/CLAUDE.md' },
          ],
          complete: true,
        },
        'agents-md': {
          table: 'agents-md@1',
          files: [{ node: '/r/AGENTS.md', source: 'convention', rule: 'instructions' }],
          complete: true,
        },
      },
      '/o': {
        'agents-md': {
          table: 'agents-md@1',
          files: [{ node: '/o/AGENTS.md', source: 'convention', rule: 'instructions' }],
          complete: true,
        },
      },
    },
    stats: {
      files: 12,
      parsed: 6,
      edges: edges.length,
      inventory: {
        complete: false,
        lookupComplete: true,
        omitted: 9,
        omittedFiles: 7,
        byTopLevel: [
          { root: '/r', name: 'docs', inventoried: 3, onDisk: 8 },
          { root: '/r', name: '.claude', inventoried: 6, onDisk: 6 },
        ],
      },
      conventions: {
        enabled: true,
        tables: ['agents-md@1', 'claude-code@1'],
        detected: [
          { harness: 'agents-md', base: '/o', root: '/o' },
          { harness: 'agents-md', base: '/r', root: '/r' },
          { harness: 'claude-code', base: '/r', root: '/r' },
        ],
        rules: [
          rule('claude-code', '/r', 'memory', 'always', ['/r/CLAUDE.md']),
          rule('claude-code', '/r', 'skills', 'trigger', ['/r/.claude/skills/s/SKILL.md']),
          rule('claude-code', '/r', 'agents', 'trigger', []),
          rule('agents-md', '/r', 'instructions', 'always', ['/r/AGENTS.md']),
        ],
      },
    },
    policy: { excluded: [], maxNodes: 20000, maxFileBytes: 1, maxTextBytes: 1, ai: false },
  } as unknown as Model;
}

test('summary logic: the extension of a name, as the Scan tab groups files', () => {
  expect(extensionOf('logo.PNG')).toBe('.png');
  expect(extensionOf('archive.tar.gz')).toBe('.gz');
  expect(extensionOf('Makefile')).toBe('');
  expect(extensionOf('.env')).toBe('');
});

test('summary logic: the scan of one project adds up to the files listed, without the symlink and the other project', () => {
  const facts = scanFacts(fixture(), '/r');
  // Read: AGENTS.md, CLAUDE.md, a.md, c.json (in part), docs/d.md, the two settings and SKILL.md.
  expect(facts).toEqual({
    listed: 14,
    read: 8,
    partlyRead: 1,
    otherTypes: 4,
    extensions: [
      { extension: '.png', count: 2 },
      { extension: '', count: 1 },
      { extension: '.sh', count: 1 },
    ],
    limited: 1,
    limitedBy: ['size'],
    failed: 1,
    unlisted: 1,
    symlinks: 1,
  });
  expect(facts.read + facts.otherTypes + facts.limited + facts.failed).toBe(facts.listed);
});

test('summary logic: every project together counts the files of both', () => {
  const facts = scanFacts(fixture(), everyProject);
  expect([facts.listed, facts.read, facts.otherTypes, facts.symlinks]).toEqual([16, 9, 5, 1]);
  expect(facts.extensions.map((item) => item.extension)).toEqual(['.png', '', '.sh', '.ts']);
});

test('summary logic: the items left out by the inventory limit, of one project or of all', () => {
  const model = fixture();
  // Five items of docs/ past the limit in r; nothing of o's first-level folders.
  expect(inventoryCut(model, '/r')).toEqual({ omitted: 5, atLeast: false });
  expect(inventoryCut(model, '/o')).toBeNull();
  expect(inventoryCut(model, everyProject)).toEqual({ omitted: 9, atLeast: false });
  // One project open: the whole count of the scan, even with no first-level folder to say it.
  const one = { ...model, roots: model.roots.slice(0, 1) } as Model;
  one.stats = {
    ...model.stats,
    inventory: { ...model.stats.inventory, lookupComplete: false, byTopLevel: [] },
  };
  expect(inventoryCut(one, '/r')).toEqual({ omitted: 9, atLeast: true });
  model.stats.inventory.complete = true;
  expect(inventoryCut(model, everyProject)).toBeNull();
});

test('summary logic: the references written in a project, by syntax, and the distinct targets not found', () => {
  const model = fixture();
  // In r: two Markdown links, one written path and one import (the scope arrow is not written); three hooks.
  const facts = referenceFacts(model, '/r', new Set());
  expect(facts).toEqual({
    written: 7,
    bySyntax: [
      { kind: 'hook', count: 3 },
      { kind: 'markdown', count: 2 },
      { kind: 'import', count: 1 },
      { kind: 'path', count: 1 },
    ],
    notFound: 2,
    expected: 0,
  });
  // Every project, with o's missing target marked as expected: counted apart.
  const all = referenceFacts(model, everyProject, new Set(['/o/gone.md']));
  expect([all.written, all.notFound, all.expected]).toEqual([9, 2, 1]);
});

test('summary logic: the hooks with a script, with the event, the matcher and only their own observations', () => {
  const hooks = hookFacts(fixture(), '/r');
  expect(
    hooks.map((hook) => [
      hook.edge.origin.split('/').at(-1),
      hook.edge.line,
      hook.event,
      hook.matcher,
      hook.states.map((state) => state.code),
    ]),
  ).toEqual([
    ['settings.json', 4, 'PreToolUse', 'Bash', ['hook-not-executable']],
    ['settings.json', 10, 'SessionStart', '', ['broken']],
    ['settings.local.json', 3, 'Stop', '', ['hook-local-only']],
  ]);
  expect(hookFacts(fixture(), '/o')).toEqual([]);
});

test('summary logic: three hooks on one line of settings.local.json each have their own states, once', () => {
  const model = fixture();
  const hooks: [string, string, string][] = [
    ['Stop', 'sh scripts/a.sh', 'scripts/a.sh'],
    ['Stop', 'sh scripts/b.sh', 'scripts/b.sh'],
    ['PreToolUse[Bash]', './scripts/falta.sh', './scripts/falta.sh'],
  ];
  model.edges = model.edges.filter((item) => item.kind !== 'hook');
  model.issues = [];
  for (const [said, command, raw] of hooks) {
    const evidence = `${said}: ${command}`;
    model.edges.push(
      edge(local, `/r/${raw.replace('./', '')}`, 'hook', { line: 1, raw, evidence }),
    );
    model.issues.push(
      issue('hook-local-only', {
        node: local,
        line: 1,
        target: command,
        evidence,
        event: said.split('[')[0],
      }),
    );
  }
  model.issues.push(issue('broken', { node: local, line: 1, target: './scripts/falta.sh' }));
  expect(hookFacts(model, '/r').map((hook) => hook.states.map((state) => state.code))).toEqual([
    ['hook-local-only'],
    ['hook-local-only'],
    ['broken', 'hook-local-only'],
  ]);
});

test('summary logic: the hooks by the folder that declares them, the root first', () => {
  const model = fixture();
  model.edges = model.edges.filter((item) => item.kind !== 'hook');
  model.issues = [];
  const declared: [string, string[]][] = [
    ['/r/B/.claude/settings.json', ['check', 'env']],
    ['/r/.claude/settings.json', ['guard', 'start']],
    ['/r/A/.claude/settings.json', ['lint', 'format', 'notify']],
    ['/r/A/.claude/settings.local.json', ['local']],
    ['/r/tools/kit/hooks/hooks.json', ['kit']],
  ];
  for (const [origin, scripts] of declared)
    scripts.forEach((script, index) =>
      model.edges.push(
        edge(origin, `/r/${script}.sh`, 'hook', {
          line: index + 2,
          raw: `${script}.sh`,
          evidence: `Stop: sh ${script}.sh`,
        }),
      ),
    );
  model.stats.conventions!.detected!.push({
    harness: 'claude-plugin',
    base: '/r/tools/kit',
    root: '/r',
  });
  const groups = hookGroups(model, hookFacts(model, '/r'));
  expect(
    groups.map((group) => [
      group.folder,
      group.root,
      group.files,
      group.hooks.map((hook) => hook.edge.raw),
    ]),
  ).toEqual([
    ['/r', true, ['/r/.claude/settings.json'], ['guard.sh', 'start.sh']],
    [
      '/r/A',
      false,
      ['/r/A/.claude/settings.json', '/r/A/.claude/settings.local.json'],
      ['lint.sh', 'format.sh', 'notify.sh', 'local.sh'],
    ],
    ['/r/B', false, ['/r/B/.claude/settings.json'], ['check.sh', 'env.sh']],
    ['/r/tools/kit', false, ['/r/tools/kit/hooks/hooks.json'], ['kit.sh']],
  ]);
  // The hooks of the fixture, all in the settings of the root: one group.
  expect(hookGroups(fixture(), hookFacts(fixture(), '/r')).map((group) => group.folder)).toEqual([
    '/r',
  ]);
});

test('summary logic: what each harness loads, always with the sizes and on demand by rule', () => {
  const model = fixture();
  const groups = loadedGroups(model, '/r');
  expect(groups.map((group) => [group.harness, group.base])).toEqual([
    ['claude-code', '/r'],
    ['agents-md', '/r'],
  ]);
  const [claude, agents] = groups;
  expect(claude.always).toEqual({
    files: [
      { node: '/r/CLAUDE.md', rule: 'memory', via: undefined, bytes: 50 },
      { node: '/r/AGENTS.md', rule: undefined, via: '/r/CLAUDE.md', bytes: 100 },
    ],
    bytes: 150,
    complete: true,
  });
  // Only the trigger rules with files: the agents rule found none.
  expect(claude.onDemand).toEqual([{ rule: 'skills', files: ['/r/.claude/skills/s/SKILL.md'] }]);
  expect(agents.always?.bytes).toBe(100);
  // Every project: o's AGENTS.md has no known size, so its sum is not complete.
  const all = loadedGroups(model, everyProject);
  expect(all.map((group) => `${group.harness} ${group.base}`)).toEqual([
    'claude-code /r',
    'agents-md /r',
    'agents-md /o',
  ]);
  expect(all[2].always).toEqual({
    files: [{ node: '/o/AGENTS.md', rule: 'instructions', via: undefined, bytes: null }],
    bytes: 0,
    complete: false,
  });
  // Conventions off: nothing loaded is said.
  model.stats.conventions!.enabled = false;
  expect(loadedGroups(model, '/r')).toEqual([]);
});

test('summary logic: what a harness loads on demand from a nested project is in that project, as in the Scan', () => {
  const model = fixture();
  model.roots.push({ ...model.roots[0], path: '/r/n', name: 'n', parent: '/r', level: 1 });
  model.stats.conventions!.rules!.push(
    rule('claude-code', '/r', 'nested-memory', 'trigger', ['/r/docs/CLAUDE.md', '/r/n/CLAUDE.md']),
  );
  const [claude] = loadedGroups(model, '/r');
  expect(claude.onDemand).toEqual([
    { rule: 'skills', files: ['/r/.claude/skills/s/SKILL.md'] },
    { rule: 'nested-memory', files: ['/r/docs/CLAUDE.md'] },
  ]);
  // Also with every project shown: each block keeps the files of its own project.
  expect(loadedGroups(model, everyProject)[0].onDemand.at(-1)).toEqual({
    rule: 'nested-memory',
    files: ['/r/docs/CLAUDE.md'],
  });
});

test('summary logic: the items of a folder by kind', () => {
  const { folders, files, symlinks, sums } = folderFacts(fixture(), '/r');
  // docs/ and .claude/; the symlink apart; nine files (the missing targets are not items).
  expect([folders, files, symlinks]).toEqual([2, 9, 1]);
  expect(sums.items).toHaveLength(12);
});

test('summary logic: the lists of a folder, what leaves it and what arrives, leave out the scope relations', () => {
  const model = fixture();
  // A scope relation into docs/, as the reader writes one from an ancestor's instructions, and one out of it.
  model.edges.push(
    edge('/r/AGENTS.md', '/r/docs/d.md', 'scope'),
    edge('/r/docs/d.md', '/r/AGENTS.md', 'scope'),
    edge('/r/docs/d.md', '/r/a.md'),
  );
  const { sums } = folderFacts(model, '/r/docs');
  const kinds = (groups: { relations: Relation[] }[]) =>
    groups.flatMap((group) => group.relations.map((relation) => relation.kind));
  expect(kinds(sums.outside)).toEqual(['markdown']);
  expect(kinds(sums.inbound)).toEqual([]);
  expect([sums.totals.written, sums.totals.outside, sums.totals.inbound]).toEqual([1, 1, 0]);
});

test('summary logic: a path from its project, with the name of another one', () => {
  const model = fixture();
  expect(placeOf(model, '/r/docs/d.md', '/r')).toBe('docs/d.md');
  expect(placeOf(model, '/o/AGENTS.md', '/r')).toBe('o/AGENTS.md');
  expect(placeOf(model, '/r/docs/d.md', everyProject)).toBe('r/docs/d.md');
  // A project's root, its own or another, by its name: never "." nor "o/.".
  expect(placeOf(model, '/r', '/r')).toBe('r');
  expect(placeOf(model, '/o', '/r')).toBe('o');
  expect(placeOf(model, '/elsewhere/x.md', '/r')).toBe('/elsewhere/x.md');
});
