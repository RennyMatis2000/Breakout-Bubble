import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

const unsignedPublishGlobal = (call) => [
  `${call}[arguments.length<3]`,
  `${call} > .arguments:nth-child(3):not(ObjectExpression)`,
  `${call} > ObjectExpression.arguments:nth-child(3):not(:has(> Property[key.name='token'], > Property[key.value='token']))`,
];

const publishGlobalNeedsToken = [
  "CallExpression[callee.name='publishGlobal']",
  "CallExpression[callee.property.name='publishGlobal']",
]
  .flatMap(unsignedPublishGlobal)
  .map((selector) => ({
    selector,
    message:
      'publishGlobal takes (channel, payload, { token }): pass a signed Realtime token as `token` in an options object written in the call.',
  }));

const typeNamed = (name) =>
  `TSTypeReference:matches([typeName.name='${name}'], [typeName.right.name='${name}'])`;

const noCastTo = (names, message) =>
  names.flatMap((name) =>
    ['TSAsExpression', 'TSTypeAssertion', 'TSTypePredicate'].flatMap((node) => [
      { selector: `${node} > ${typeNamed(name)}.typeAnnotation`, message: message(name) },
      { selector: `${node} > .typeAnnotation ${typeNamed(name)}`, message: message(name) },
    ]),
  );

const visibleViewIsBuiltOnlyByDomain = noCastTo(
  ['VisibleView'],
  () => 'Only visibleSet() in src/domain/visible.ts may produce a VisibleView.',
);

const visibleObjectsAreBuiltOnlyByDomain = noCastTo(
  ['VisibleObject'],
  () =>
    'Only visibleSet() in src/domain/visible.ts may produce a VisibleObject: take it from a VisibleView, never cast stored evidence or a literal.',
);

const promptsAreBuiltOnlyByBudgetPrompt = noCastTo(
  ['Prompt', 'BudgetedPrompt'],
  (name) =>
    `Only budgetPrompt() in src/domain/prompt.ts may produce a ${name}: build it from a VisibleView.`,
);

const modelCallsCarryOnlyABudgetedPrompt = noCastTo(
  ['ModelCall'],
  () =>
    'Never cast to ModelCall or a part of it: write the call so tsc checks that its prompt is budgetPrompt(view, protocol).prompt.',
);

const specsWaitForWhatThePageShows = [
  {
    selector:
      "CallExpression[callee.property.name='waitForLoadState'][arguments.0.value='networkidle']",
    message:
      'Jira keeps polling, so networkidle never comes: wait for an element the page shows (AGENTS.md, Verification).',
  },
  {
    selector: "Property[key.name='waitUntil'][value.value='networkidle']",
    message:
      'Jira keeps polling, so networkidle never comes: wait for an element the page shows (AGENTS.md, Verification).',
  },
  {
    selector: "CallExpression[callee.property.name='waitForTimeout']",
    message: 'A timed wait is a guess: wait for an element the page shows.',
  },
];

const domainStaysPure = [
  {
    selector: "NewExpression[callee.name='Date'][arguments.length=0]",
    message: 'The domain core is pure: take the time as an argument, never read the clock.',
  },
];

const onlyModelCallsProviders = {
  globals: [
    {
      name: 'fetch',
      message: 'Only src/model calls outside services: use the ModelAdapter port.',
    },
  ],
  properties: [
    {
      property: 'fetch',
      message:
        'Only src/model calls outside services (api.fetch, globalThis.fetch and the like): use the ModelAdapter port. requestJira and requestConfluence stay allowed.',
    },
  ],
  imports: {
    paths: [
      {
        name: '@forge/api',
        importNames: ['fetch'],
        message: 'Only src/model calls outside services: use the ModelAdapter port.',
      },
    ],
  },
};

const frontendReachesBackEndOnlyThroughResolvers = {
  imports: {
    name: '@forge/bridge',
    allowImportNames: ['invoke', 'makeInvoke', 'realtime', 'view', 'router'],
    message:
      'src/frontend reaches the back end only through resolvers: use invoke or makeInvoke, the Realtime subscribe functions, view and router, never a product REST or other data-access helper.',
  },
  properties: ['publish', 'publishGlobal'].map((property) => ({
    object: 'realtime',
    property,
    message: 'src/frontend only subscribes to Realtime; src/notify publishes.',
  })),
};

const promptsAreBuiltOnlyFromAVisibleView = {
  regex: '(^|/)domain(/index(\\.ts)?)?$',
  allowImportNames: [
    'VisibleView',
    'VisibleObject',
    'ReviewMode',
    'Claim',
    'CollabId',
    'EvidenceKind',
    'ModelTurnKind',
    'ObjectId',
    'SeatId',
    'Prompt',
    'ModelTool',
    'PromptProtocol',
    'modelTools',
    'promptBudget',
    'evidenceLimits',
    'trimOrder',
    'TrimmedPart',
    'neverTrimmed',
    'briefKinds',
    'BriefKind',
  ],
  message:
    'A prompt is built only from a VisibleView: the prompt builder takes VisibleView and the types inside it, never CollabState, stored entities or the unbranded VisibleContent.',
};

export default defineConfig([
  globalIgnores([
    'docs/decisions/**',
    'test-results/**',
    'playwright-report/**',
    '.claude/**',
    'e2e/.auth/**',
  ]),
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    extends: [tseslint.configs.recommendedTypeChecked, tseslint.configs.strict],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      'no-console': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-expect-error': 'allow-with-description',
          'ts-ignore': 'allow-with-description',
          'ts-nocheck': true,
          'ts-check': false,
          minimumDescriptionLength: 10,
        },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { fixStyle: 'separate-type-imports' },
      ],
      '@typescript-eslint/consistent-type-exports': 'error',
      'no-restricted-syntax': [
        'error',
        ...publishGlobalNeedsToken,
        ...visibleViewIsBuiltOnlyByDomain,
        ...visibleObjectsAreBuiltOnlyByDomain,
        ...promptsAreBuiltOnlyByBudgetPrompt,
        ...modelCallsCarryOnlyABudgetedPrompt,
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'baseline/**/*.ts'],
    ignores: ['src/model/**'],
    rules: {
      'no-restricted-globals': ['error', ...onlyModelCallsProviders.globals],
      'no-restricted-properties': ['error', ...onlyModelCallsProviders.properties],
      'no-restricted-imports': ['error', onlyModelCallsProviders.imports],
    },
  },
  {
    files: ['src/frontend/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            ...onlyModelCallsProviders.imports.paths,
            frontendReachesBackEndOnlyThroughResolvers.imports,
          ],
        },
      ],
      'no-restricted-properties': [
        'error',
        ...onlyModelCallsProviders.properties,
        ...frontendReachesBackEndOnlyThroughResolvers.properties,
      ],
    },
  },
  {
    files: ['src/turns/prompt*.ts', 'src/turns/prompt*/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: onlyModelCallsProviders.imports.paths,
          patterns: [promptsAreBuiltOnlyFromAVisibleView],
        },
      ],
    },
  },
  {
    files: ['e2e/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...publishGlobalNeedsToken,
        ...visibleViewIsBuiltOnlyByDomain,
        ...visibleObjectsAreBuiltOnlyByDomain,
        ...promptsAreBuiltOnlyByBudgetPrompt,
        ...modelCallsCarryOnlyABudgetedPrompt,
        ...specsWaitForWhatThePageShows,
      ],
    },
  },
  {
    files: ['src/domain/**/*.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...onlyModelCallsProviders.globals,
        { name: 'crypto', message: 'The domain core is pure: take random values as arguments.' },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'Date',
          property: 'now',
          message: 'The domain core is pure: take the time as an argument.',
        },
        {
          object: 'Math',
          property: 'random',
          message: 'The domain core is pure: take random values as arguments.',
        },
        ...onlyModelCallsProviders.properties,
      ],
      'no-restricted-syntax': [
        'error',
        ...publishGlobalNeedsToken,
        ...visibleViewIsBuiltOnlyByDomain,
        ...visibleObjectsAreBuiltOnlyByDomain,
        ...promptsAreBuiltOnlyByBudgetPrompt,
        ...modelCallsCarryOnlyABudgetedPrompt,
        ...domainStaysPure,
      ],
    },
  },
  {
    files: ['src/domain/visible.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...publishGlobalNeedsToken,
        ...promptsAreBuiltOnlyByBudgetPrompt,
        ...modelCallsCarryOnlyABudgetedPrompt,
        ...domainStaysPure,
      ],
    },
  },
  {
    files: ['src/domain/prompt.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...publishGlobalNeedsToken,
        ...visibleViewIsBuiltOnlyByDomain,
        ...visibleObjectsAreBuiltOnlyByDomain,
        ...modelCallsCarryOnlyABudgetedPrompt,
        ...domainStaysPure,
      ],
    },
  },
  {
    files: ['src/log/logger.ts'],
    rules: {
      'no-console': 'off',
    },
  },
  {
    files: ['**/*.{js,cjs,mjs}'],
    extends: [tseslint.configs.disableTypeChecked],
  },
]);
