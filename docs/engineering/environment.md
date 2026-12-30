# Mira Cloud — Environment and promotion contract

**Maintainer decision, 2026-12-30.** Mira Cloud has two release branches, **`dev → prod`**. Start promotion as soon as the integrated change passes review and required checks. There is no hosted development or acceptance server to wait for.

## Repository exception

This repository omits the separate `test` promotion stage in the [Organization environment model](https://github.com/uichat-mira/.github/blob/main/docs/engineering/environment-model.md). A second source branch provided no additional runtime evidence. Review the exact integrated revision on `dev`, run the applicable local and CI checks, and retain the protected production PR and deployment controls. The [Organization testing standard](https://github.com/uichat-mira/.github/blob/main/docs/engineering/testing-standard.md) still defines the evidence levels.

| Branch | Responsibility | Deployment |
| --- | --- | --- |
| `dev` | Default branch for integration, review and source acceptance | Local and CI checks only |
| `prod` | Reviewed production source promoted directly from this repository's `dev` | Explicit Tencent production workflow |

Short-lived `feat/*` branches target `dev` by PR. They add no release stage. `main` is historical. An existing `test` ref has no role in the approved route. This decision does not delete branches or change other repositories.

## Promotion

> **Workflow mismatch recorded 2026-12-30.** The [Mira Gate workflow](../../.github/workflows/mira-gate.yml) still requires a `test` head for PRs into `prod`. It will reject the approved `dev` source until the guard is updated. Report this as a release blocker. Do not route through `test`, bypass protection or claim a deployment.

1. Review the integrated `dev` SHA and the complete diff against `prod`. Resolve unexpected changes or failing checks before release.
2. Immediately open the same-repository `dev → prod` PR for the verified candidate. Require an up-to-date branch, approving review and passing Mira Gate. If the candidate changes, recheck the new SHA.
3. After promotion, use the [Tencent runbook](../operations/tencent-production.md) to explicitly deploy the approved `prod` SHA. A push or merge alone does not deploy.
4. Verify the deployed SHA and service health, then exercise the scoped production-only flows. Record what passed, failed or remains unverified and the recovery action for any failure.

## Validation and evidence

- **Before promotion** run applicable T1–T3 checks. Run `node scripts/check-docs.mjs` for the documentation contract and `pnpm check` for workspace validation. Mira Gate also runs ephemeral PostgreSQL integration and production Docker, Compose and Caddy checks. Keep the review and check results tied to the tested commit.
- **T4 is unavailable** without a deployed non-production environment. Static previews and local tests do not establish T4. Never substitute a production endpoint, including Cloud Auth or Cloud Pi, for a test server.
- **After deployment** record T5 smoke results against the exact production revision. Verify HTTPS, API health and readiness. Separately record the observed business outcomes that require a live service. Service readiness alone cannot prove login, task execution or delivery. Keep paid calls, external messages and production writes within their authorized scope.

## Production boundary

Only `prod` can release to `cloud.tomzlab.cn` on Tencent. Verify current GitHub branch protection before release. Use the approved [deployment workflow](../../.github/workflows/tencent-prod-deploy.yml), Tencent credentials and pinned SSH identity. Keep PostgreSQL private. Cloud Auth and Cloud Pi have separate owners and deployments.

Do not provision additional hosted environments, URLs or secrets without a separate decision.
