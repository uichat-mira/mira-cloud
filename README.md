# Mira Cloud

> **One Account, Multiple Runtimes, Shared Work.**

**[Oh My Mira! (OMM)](docs/architecture/omm-private-space-and-wake.md)** is a personal cloud workspace. It runs confirmed work while the browser is closed and keeps each account's drafts, conversations and reports in its own space.

- **Released scope.** [OMM 08](docs/architecture/omm-08-conversation.md) introduced private text chat and editable delegation drafts. A user must review and confirm a draft before the host schedules work. [Release #138](https://github.com/uichat-mira/mira-cloud/pull/138) records the single-account private deployment and the limits of its production checks.
- **Proposed scope.** [OMM 09](docs/architecture/omm-09-agent.md) describes how an immediate question could use authorized read-only tools, wait for a decision, recover and return verifiable sources. It includes the Hermes Agent comparison and pending acceptance criteria.

## Engineering base

The **Node 24 / pnpm 10 / TypeScript strict** workspace contains a React Web app, Hono API, Drizzle/PostgreSQL persistence and the [Pi Durable space runtime](packages/omm-runtime/). The [product architecture](docs/architecture/v0.4.md) and [ADR-003](docs/decisions/ADR-003-hono-drizzle-postgres-deployment.md) define the system boundaries.

Prerequisites: Node.js 24 and Corepack. pnpm is pinned by `packageManager` in `package.json`.

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm check
```

`pnpm check` runs Prettier, ESLint, TypeScript strict checking and Vitest T1 unit tests. Before recursing, it also verifies that every `apps/*` / `packages/*` workspace package declares a runnable `check` script, so a later Web/API package cannot be silently skipped. This covers local unit/source/HTTP testing; the separate required PostgreSQL Integration job establishes real DB T3, never OAuth, Agent execution, hosted T4/T5 or deployment.

The workspace has real Web/API packages and a separate prod-only infrastructure delivery path; design documents and `prototypes/` remain non-runtime references. Verify live deployment and integrations separately.

## Current decisions

- **Identity.** [Cloud Auth](https://github.com/uichat-mira/cloud-auth) owns identity, grants and service credentials. The [first-party cloud client](apps/api/src/identity/platform.ts) uses OAuth with PKCE. Interactive sessions and offline work have separate authorization. OMM consumes the account's authorized catalog.
- **Runtime.** The [space host](apps/api/src/host/host.ts) schedules space wake-ups using the PostgreSQL index. Pi Durable owns task execution and checkpoints in one SQLite database per space. [Cloud Pi](https://github.com/uichat-mira/cloud-pi) retains its existing runs and scheduler.
- **Work.** [Confirmed delegations](docs/architecture/omm-05-sources.md) may use one supported read-only operation on one service instance. [Model settings](docs/architecture/omm-07-models.md) control chat, drafting and briefing generation separately. Desktop tools, files and cross-runtime handoffs require their own permission.
- **Web.** The [workbench contract](docs/product/workbench.md) separates the public entry, private workspace and offline demo. The [delegation prototype](docs/product/delegation-intelligent-ui.md) describes the intended experience. See the feature-specific documents for implemented paths.

## Open-source license

Mira Cloud is **publicly available under the [MIT License](LICENSE)**. Contributions must respect third-party license and privacy boundaries; product design docs and mock interfaces are not proof of running cloud services.

## Repository governance and environment reality

Mira Cloud releases through **`dev → prod`**. Open feature PRs against `dev`. Once review and required checks pass on the integrated revision, immediately promote it by PR to `prod`. There is no hosted development server or intermediate release branch. See the [repository release policy](docs/engineering/environment.md).

Mira Gate checks the documentation, workspace, PostgreSQL integration and production package. Only the [explicit Tencent deployment](docs/operations/tencent-production.md) can put a production revision online. Verify its health and production-only behavior against the deployed SHA.

Keep `prod` protected. Require a PR, at least one approving review, a passing `Mira Gate` on an up-to-date branch and resolution of review conversations. Dismiss stale approvals, enforce the policy for administrators and disallow force pushes and deletion. Verify the effective settings before release.

## Repository automation (limited scope)

- **OpenCode paid Worker:** [Mira External Worker](.github/workflows/mira-external-worker.yml) is a thin caller of an immutable [Organization reusable workflow](https://github.com/uichat-mira/.github/blob/main/.github/workflows/mira-external-worker.yml). It runs **only** when a repository maintainer with verified write access explicitly comments `/worker run` on an eligible open Issue, or manually dispatches that Issue from the default `dev` branch. One Issue is serialized at a time; Worker proposes a **Draft PR into dev**, not a merge or release. The run needs the private Actions secret `AI_PROVIDER_OPENCODE_GO_KEY` to be accessible to this repository. The existence of an org secret grant is **not verified** by committing this workflow. Do not invoke a paid run merely to test enrollment.
- **CodeRabbit:** Already installed at the Organization level and has posted on [this repository's PR #6](https://github.com/uichat-mira/mira-cloud/pull/6). Inherited Organization settings are retained; no repository override or duplicate review workflow is necessary. On the current Free plan, complete reviews can be rate-limited or limited to summaries. CodeRabbit is **advisory**, not Mira Gate or acceptance authority. See the [Organization CodeRabbit integration](https://github.com/uichat-mira/.github/blob/main/ai-review/providers/coderabbit.md).
- **Production source guard.** The [workflow](.github/workflows/mira-gate.yml) requires `prod` PRs to originate from this repository’s `dev` branch. See the [promotion contract](docs/engineering/environment.md#promotion).

No other agent, review provider, server, environment or deployment automation is connected by this change.

## Design system and component plan

- [`DESIGN.md`](DESIGN.md) is the **Mira Cloud Web design-consumption specification**. Mira Desktop shared design assets are the pinned visual/token and generic-component baseline; Mira Mobile contributes responsive/touch/WebView interaction guidance only.
- [MiraDesign component guide](docs/design/mira-design-components.md) and [Web design guidelines](docs/design/mira-design-guidelines.md) are the Cloud-native documentation baseline. The [final cutover matrix](docs/design/mira-design-cutover.md) covers the full pinned Desktop shared-UI inventory and records migrated, adapted, consolidated, deferred and excluded outcomes. No independently published npm component library.
- The existing [workbench prototype](prototypes/workbench-v0.1/) is mock HTML and predates this specification; it has not been migrated or validated for all themes.

## Technology stack initiative

The [initial technical design](docs/architecture/initial-technical-design.md) records the [AGT-040](https://github.com/uichat-mira/mira-cloud/issues/4) proposal. [ADR-003](docs/decisions/ADR-003-hono-drizzle-postgres-deployment.md) supersedes ADR-002 for the backend, database and deployment. See the [coding standard](docs/engineering/coding-standard.md) for implementation requirements.

## Contents

| Path | Purpose |
| --- | --- |
| [`docs/architecture/v0.4.md`](docs/architecture/v0.4.md) | Product architecture v0.4; follow latest technical ADR for backend/storage choices |
| [`docs/architecture/initial-technical-design.md`](docs/architecture/initial-technical-design.md) | Initial Core API, data, auth and failure semantics design |
| [`docs/decisions/ADR-003-hono-drizzle-postgres-deployment.md`](docs/decisions/ADR-003-hono-drizzle-postgres-deployment.md) | Current preferred technology/deployment decision |
| [`docs/engineering/coding-standard.md`](docs/engineering/coding-standard.md) | Agent/contributor coding and security conventions |
| [`docs/decisions/ADR-002-full-stack-technology.md`](docs/decisions/ADR-002-full-stack-technology.md) | Historical technology decision; superseded for new Core, DB and deployment by ADR-003 |
| [`docs/product/workbench.md`](docs/product/workbench.md) | Workspace product contract and entrypoint for domain-specific UX decisions |
| [`docs/product/delegation-intelligent-ui.md`](docs/product/delegation-intelligent-ui.md) | Approved D01–D31 product contract for long-running intelligent work delegation |
| [`docs/product/delegation-technical-validation.md`](docs/product/delegation-technical-validation.md) | Unverified implementation risks and evidence gates for delegation |
| [`docs/research/delegation/README.md`](docs/research/delegation/README.md) | Staged technical research evidence for delegation; separates source review from POC validation |
| [`docs/decisions/ADR-001-repository-scope.md`](docs/decisions/ADR-001-repository-scope.md) | Scope and truth-source boundaries for this design phase |
| [`prototypes/workbench-v0.1/`](prototypes/workbench-v0.1/) | Previously created standalone HTML interaction demo, **non-production reference only** |

## What is explicitly **not** authorized by this repository

- The published scope does not authorize additional accounts, Cloud Pi migration or deployment. `Mira Gate` and ephemeral PostgreSQL T3 cover the checks they run.
- No GitHub Issues / engineering cards or automatic changes to existing projects merely because they are mentioned in a design.
- No assumption that future API endpoints, OAuth scopes or cross-device capabilities already exist.

## Current source-of-truth links

- [Organization instructions](https://github.com/uichat-mira/.github/blob/main/AGENTS.md)
- [Mira Desktop Phase III product contract](https://github.com/uichat-mira/mira-desktop/issues/315)
- [Cloud Pi product design](https://github.com/uichat-mira/cloud-pi/blob/dev/docs/product-design.md)
- [Cloud terminal identity and offline authorization](docs/architecture/omm-03-identity.md)

Product/design contracts describe the agreed target behavior; technical validation plans remain unverified until evidenced. Actual repository code and deployed runtime remain authoritative for implementation state.

## Local Hono HTTP transport (AGT-043)

The `apps/api` package implements a minimal Hono HTTP process; local runs and tests do not establish that a given production version is live or connected to an Agent backend. It uses Node 24, Hono, Zod and a bounded request-ID/error contract.

```bash
pnpm install --frozen-lockfile
pnpm --filter @mira-cloud/api dev
# On another local shell: curl -i http://127.0.0.1:3000/api/v1/health
pnpm check
pnpm --filter @mira-cloud/api build
```

`GET /api/v1/health` returns this process's own liveness/version; it makes **no** statement about Cloud Auth, Cloud Pi or PostgreSQL availability. `?detail=basic` is the only optional diagnostic query parameter. Unexpected/duplicate parameters return `INVALID_QUERY` (400), unsupported methods `METHOD_NOT_ALLOWED` (405), missing routes `NOT_FOUND` (404), and internal exceptions a scrubbed `INTERNAL_ERROR` (500). Errors carry a request ID. All HTTP integration tests use an actual ephemeral TCP listener and disable machine-wide proxy routing for loopback requests.

Cloud Auth and Cloud Pi integration are not implied by this local HTTP contract. Production infrastructure and credentials are governed separately by [Tencent production delivery](docs/operations/tencent-production.md); no secrets belong in this repository.

## Local React Web workspace (AGT-042)

The `apps/web` package provides a **React 19 / Vite / Tailwind CSS 4** workbench. The [entry point](apps/web/src/main.tsx) selects the public shell or the private desk. The API enforces session and account checks independently of the page.

Cloud and the offline prototype share navigation and visual components. Normal `dev` and `build` use the Cloud entry. Production packaging starts from `apps/web/dist/`. The [private Web entry](scripts/omm-web-entry.mjs) is built separately from those assets. No query string, deep link or stored draft enables the demo.

To exercise the complete overnight prototype, use a separate local origin.

```sh
pnpm --filter @mira-cloud/web dev:demo       # 127.0.0.1:5174
pnpm --filter @mira-cloud/web build:demo     # apps/web/dist-demo/
pnpm --filter @mira-cloud/web preview:demo   # 127.0.0.1:4174
```

Demo records use the `omm:demo:v1:` namespace. Older prototype drafts are neither migrated nor deleted. The demo has no API proxy, and its static HTML blocks network connections. CI checks both module graphs and the 500,000-byte limit for every JavaScript chunk in both builds.

AGT-047 establishes the MiraDesign Foundation in `apps/web/src/theme/mira-design/`. Its visual tokens come from byte-identical snapshots of `uichat-mira/mira-desktop` pinned at full Git commit `5036067d3a87ba95d798e01ededc7fbd678327de` (`colorThemes.ts`, `styles.css`, `tailwind.config.cjs`). The upstream files are verified by Git blob SHA tests and mapped into semantic Web CSS and Tailwind CSS 4 theme variables via `pnpm --filter @mira-cloud/web tokens:generate`. CI verifies the generated artifacts, all four Desktop presets in light/dark, text contrast and that the former Mobile-derived token authority is gone. No new manual color palette is maintained.

```bash
pnpm install --frozen-lockfile
pnpm --filter @mira-cloud/web dev
pnpm --filter @mira-cloud/web build
pnpm check
```

The public shell stores local appearance preferences. In the private desk, [server-side sessions](apps/api/src/identity/routes.ts) use a secure HttpOnly cookie. The API keeps model credentials and service tickets out of browser storage.

## PostgreSQL / Drizzle metadata foundation (AGT-044)

AGT-044 adds exactly one **Mira Cloud-owned** table: `task_metadata` (UUID, external Cloud Auth owner reference, idempotency key, SHA-256 definition hash, positive spec revision, description and creation time). This is not an independent Cloud Pi Task/Run or scheduler.

- A bounded `pg` Pool (default max **4**, maximum **5**) is only created when `DATABASE_URL` is configured; credentials are never committed.
- The typed repository always filters by owner. A unique (owner, idempotency key) index prevents duplicate records. A conflicting payload fails instead of silently reusing a key. There is **no public create-task HTTP endpoint**; future callers must derive owner identity from verified Cloud Auth claims.
- `GET /api/v1/health` reports only Hono process liveness. `GET /api/v1/ready` reports database readiness, returning a safe 503 for missing/unreachable/unauthorized connections without secrets.
- Drizzle Kit generates reviewable SQL under `apps/api/drizzle/`. Never run an unreviewed schema push against production.
- GitHub Actions runs an **ephemeral PostgreSQL 16.8-alpine** service, applies versioned migrations twice and tests concurrent idempotency, owner filtering, schema constraints, rollback, rejected credentials and bounded connections. This is required by Mira Gate.

```bash
pnpm install --frozen-lockfile
pnpm --filter @mira-cloud/api db:check
pnpm check
# Only with an isolated local PostgreSQL and a test DATABASE_URL:
pnpm --filter @mira-cloud/api db:migrate
pnpm --filter @mira-cloud/api test:integration
```

CI test credentials are ephemeral only. No hosted development database, production database, open 5432 port, production volume, deploy workflow or promotion is configured by this card.

## Live local Web → API → PostgreSQL status (AGT-045)

Opening `/diagnostics` in the Cloud workbench requests two existing same-origin endpoints, `GET /api/v1/health` for Hono process liveness and `GET /api/v1/ready` for PostgreSQL readiness. It clearly distinguishes checking, API unavailable, invalid API responses, unconfigured DB, unreachable DB and ready. Use **重新检查** to refresh after a connection or database change; stale/aborted requests cannot replace newer results.

### Local startup

From two terminals after `pnpm install --frozen-lockfile`:

```bash
# Terminal A: optional DATABASE_URL for a locally controlled PostgreSQL 16 instance.
# With DATABASE_URL set, apply reviewed migrations before starting the API:
pnpm --filter @mira-cloud/api db:migrate
pnpm --filter @mira-cloud/api dev
# Hono listens at http://127.0.0.1:3000

# Terminal B:
pnpm --filter @mira-cloud/web dev
# Vite serves http://127.0.0.1:5173, proxies /api to local 127.0.0.1:3000
```

Without `DATABASE_URL`, the Hono API still starts and reports **database not configured**, not "user logged out" or a fake ready state. Without Hono, Web reports the API as unreachable. Restart services or repair the DB and use the explicit **重新检查** control.

The Vite proxy is **only for local dev/preview**; do not infer its behavior as the Tencent production API routing or proof of an OAuth session/Agent Runtime. The prod-only infrastructure contract is governed by [the Tencent runbook](docs/operations/tencent-production.md).

GitHub CI's required PostgreSQL Integration job now launches **actual Vite + compiled Hono + ephemeral PostgreSQL** and tests ready → API offline → DB unconfigured → DB unreachable → ready again through real proxied HTTP requests. The Web's contract and retry/race behavior are covered by component tests. This is local/CI T1–T3 only, **not** browser device T4, live prod, or an authenticated Cloud Pi connection.

## Tencent production delivery

The production domain is **cloud.tomzlab.cn**. The manual [Tencent workflow](.github/workflows/tencent-prod-deploy.yml) deploys a specific promoted `prod` commit. See the [production runbook](docs/operations/tencent-production.md) for the base deployment and the [private host runbook](docs/operations/omm-private-host.md) for account admission, encrypted backup and recovery. Verify each release against its deployment record. Check authenticated journeys and external provider charges separately.
