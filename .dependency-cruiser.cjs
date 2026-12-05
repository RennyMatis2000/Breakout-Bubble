const mayImport = {
  domain: [],
  log: [],
  engine: ['domain', 'log'],
  turns: ['domain', 'engine', 'log'],
  store: ['domain', 'log'],
  lens: ['domain', 'log'],
  model: ['domain', 'log'],
  notify: ['domain', 'log'],
  confluence: ['domain', 'log'],
  seed: ['domain', 'log'],
  resolvers: ['domain', 'engine', 'lens', 'model', 'notify', 'seed', 'log'],
  rovo: ['domain', 'engine', 'lens', 'log'],
  frontend: ['domain'],
  testing: ['domain', 'engine'],
};

const baselineMayImport = ['domain', 'engine', 'turns', 'model', 'seed', 'testing'];

const testFile = '\\.test\\.tsx?$';

const ownOrAllowed = (name, allowed) => `^src/(${[name, ...allowed].join('|')})/`;

const layoutRules = Object.entries(mayImport).map(([name, allowed]) => ({
  name: `layout-${name}`,
  comment: `src/${name} may import only ${allowed.length > 0 ? allowed.join(', ') : 'itself'} (architecture.md, Modules).`,
  severity: 'error',
  from: { path: `^src/${name}/`, pathNot: testFile },
  to: { path: '^src/', pathNot: ownOrAllowed(name, allowed) },
}));

const pureModules = ['domain', 'log'].map((name) => ({
  name: `${name}-imports-nothing`,
  comment: `src/${name} imports no package, built-in or other module.`,
  severity: 'error',
  from: { path: `^src/${name}/`, pathNot: testFile },
  to: { pathNot: `^src/${name}/` },
}));

const onlyOwnerImports = (pkg, owner) => ({
  name: `only-${owner}-imports-${pkg.replace(/[@/]/g, '-').replace(/^-+/, '')}`,
  comment: `Only src/${owner} imports ${pkg} (guardrails.md, layout).`,
  severity: 'error',
  from: { pathNot: `^src/${owner}/` },
  to: { path: `(^|/)node_modules/${pkg}/` },
});

const wiringEntry = '^src/engine/ports\\.ts$';

const moduleEntries = ['^src/[^/]+/index\\.tsx?$', wiringEntry];

module.exports = {
  forbidden: [
    ...layoutRules,
    ...pureModules,
    {
      name: 'modules-meet-only-at-their-index',
      comment:
        'A module reaches another only through its index.ts (decision 0007); src/engine/ports.ts is the one other entry, for wiring.',
      severity: 'error',
      from: { path: '^src/([^/]+)/' },
      to: { path: '^src/', pathNot: ['^src/$1/', ...moduleEntries] },
    },
    {
      name: 'root-and-baseline-meet-modules-only-at-their-index',
      comment:
        'src/index.ts and baseline/ reach a module only through its index.ts or the wiring entry.',
      severity: 'error',
      from: { path: '^(src/index\\.ts$|baseline/)' },
      to: { path: '^src/[^/]+/', pathNot: moduleEntries },
    },
    {
      name: 'only-wiring-reaches-the-store-port',
      comment:
        'Only engine writes collab tables: CollabStore, Ports and CreateEngine live in src/engine/ports.ts, which only the engine, the composition root, the fakes and the baseline import.',
      severity: 'error',
      from: { pathNot: '^(src/(engine|testing)/|src/index\\.ts$|baseline/)' },
      to: { path: wiringEntry },
    },
    onlyOwnerImports('@forge/sql', 'store'),
    onlyOwnerImports('@forge/realtime', 'notify'),
    {
      name: 'frontend-reaches-back-end-only-through-resolvers',
      comment:
        'src/frontend uses @forge/react, @forge/bridge and react, and imports src/domain for types only.',
      severity: 'error',
      from: { path: '^src/frontend/', pathNot: testFile },
      to: {
        dependencyTypes: ['npm', 'npm-dev', 'npm-optional', 'npm-peer', 'npm-no-pkg', 'core'],
        pathNot: '(^|/)node_modules/(react|@forge/react|@forge/bridge)/',
      },
    },
    {
      name: 'frontend-imports-domain-types-only',
      comment: 'src/frontend imports only the PanelView view models, as types.',
      severity: 'error',
      from: { path: '^src/frontend/', pathNot: testFile },
      to: { path: '^src/domain/', dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'prompt-builder-imports-only-domain',
      comment:
        'The prompt builder takes a VisibleView, so it imports only from src/domain (guardrails.md, other).',
      severity: 'error',
      from: { path: '^src/turns/prompt', pathNot: testFile },
      to: { pathNot: '^src/domain/' },
    },
    {
      name: 'layout-baseline',
      comment: `baseline/ may import only ${baselineMayImport.join(', ')} from src (architecture.md, Modules).`,
      severity: 'error',
      from: { path: '^baseline/' },
      to: { path: '^src/', pathNot: `^src/(${baselineMayImport.join('|')})/` },
    },
    {
      name: 'nothing-imports-the-composition-root',
      comment: 'src/index.ts wires the app; no module depends on it.',
      severity: 'error',
      from: { pathNot: '^src/index\\.ts$' },
      to: { path: '^src/index\\.ts$' },
    },
    {
      name: 'app-code-uses-no-dev-dependency',
      comment: 'Deployed code may not depend on test or build tooling.',
      severity: 'error',
      from: { path: '^src/', pathNot: testFile },
      to: { dependencyTypes: ['npm-dev'] },
    },
    {
      name: 'composition-root-imports-no-testing',
      comment:
        'src/index.ts wires the real engine, store, lenses, model routes and turns worker, never the fakes in src/testing (architecture.md, Modules).',
      severity: 'error',
      from: { path: '^src/index\\.ts$' },
      to: { path: '^src/testing/' },
    },
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'not-to-unresolvable',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'no-non-package-json',
      severity: 'error',
      from: {},
      to: { dependencyTypes: ['npm-no-pkg', 'npm-unknown'] },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
  },
};
