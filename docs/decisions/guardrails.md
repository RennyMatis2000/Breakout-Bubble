# breakout-bubble: guardrails

Each rule is paired with the check that enforces it. The first PR sets these checks up, so every later PR is held to them by tooling, not by instructions.

| Kind | Rule | Enforced by |
|---|---|---|
| layout | domain imports nothing; only engine writes collab tables; only store imports @forge/sql; only notify imports @forge/realtime; only model calls the model providers; frontend reaches the back end only through resolvers. | dependency-cruiser rules in npm run ci |
| banned-api | The domain core stays pure: no fetch, Date.now or Math.random in src/domain. | ESLint no-restricted-globals and no-restricted-properties scoped to src/domain |
| banned-api | Every publishGlobal call passes a signed token. | ESLint no-restricted-syntax selector for publishGlobal calls with fewer than three arguments |
| banned-api | No console output except through the app logger, which drops evidence text and prompts. | ESLint no-console with src/log/logger.ts exempt |
| comments | No comments except licence headers, gotchas forced by an outside dependency, formatter pragmas, public API doc comments and issue links. | a CI script over the TypeScript AST with that allowlist |
| secrets | No keys, tokens or passwords in the repo; model API keys live in Forge encrypted environment variables. | gitleaks in npm run ci and as a pre-commit hook |
| docs | Markdown only in docs/decisions/, docs/feature-map.md, README.md, .claude/skills/*/SKILL.md, skills/*/SKILL.md and skills/*/references/*.md (the rovo:skill layout Forge requires), AGENTS.md and CLAUDE.md. | a CI script that fails on a new *.md elsewhere |
| verification | docs/feature-map.md lists each feature, how a user reaches it and the command that proves its done_means by driving the real app; each PR saves that proof. | Playwright per feature-map entry on the development site, plus fast-check property tests for the domain core |
| formal | The reveal happens exactly once and no position is visible to the other side before both are sealed, under parallel and repeated queue deliveries; owned by the engine's phase machine. | a TLA+ model of the collab flow checked by TLC in CI, built by the PR that builds the engine with pstack's create-formal-verification-skill |
| other | Prompts are built only from a VisibleView, a branded type that only domain's visibleSet() constructs. | TypeScript branded type checked by tsc --noEmit, plus a dependency-cruiser rule that the prompt builder imports VisibleView only from domain |
| other | Strict types, no any, no ts-ignore without a reason, formatted code. | tsconfig strict: true, @typescript-eslint/no-explicit-any, @typescript-eslint/ban-ts-comment, prettier --check |
| other | The app bills its developer nothing: the manifest declares no llm module and no container services, and egress goes only to the two free model providers. | a CI script that parses manifest.yml and fails on an llm or containers module or on an egress domain outside the allowlist |
| ci-supply-chain | Actions pinned to full commit SHAs, top-level contents: read, installs from the lockfile, stale runs cancelled, Dependabot cooldown of 3 to 7 days. | zizmor in CI plus .github/dependabot.yml |
