## Purpose and source of truth

- Linked existing Issue / task contract (if any):
- What changed, and why:
- Current canonical design section:

## Scope

- In scope:
- Explicitly unchanged (Cloud Auth / Cloud Pi / Mobile / Desktop / live services):
- Design-only, or separate authorized implementation work?

## Verification

- [ ] `node scripts/check-docs.mjs` actually passed (include commit and result)
- [ ] No deployment, secrets, production endpoints, or server configuration introduced
- [ ] New API/permission/feature claims are marked proposed unless verified against owner implementation
- [ ] T4 marked unavailable without a hosted non-production environment
- [ ] Production-only checks listed with expected results, or marked inapplicable. T5 claims identify the deployed SHA and actual smoke results.

## Review / promotion

- Destination branch and reviewed SHA (feature PR to `dev` or [`dev → prod`](https://github.com/uichat-mira/mira-cloud/blob/dev/docs/engineering/environment.md) promotion):
- Reviewer decision and outstanding design questions:
- For release PRs, record the complete candidate diff, any blocker and the recovery plan. Deployment is a separate explicit step.
