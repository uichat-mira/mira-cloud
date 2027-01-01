# Tencent Mira Cloud production runbook

For the controlled single-account conversion, use the [private host runbook](omm-private-host.md). The workflow defaults to public mode. The authenticated API requires a verified off-host drill before account admission.

**Status:** authorized release candidate. This page is not evidence of a live service.

## Authorized access

- Production-only manual GitHub workflow: .github/workflows/tencent-prod-deploy.yml
- Only Tencent Organization Secrets: TX_DEPLOY_HOST, TX_DEPLOY_USER, TX_DEPLOY_PASSWORD. Root password is never logged or copied into a file.
- Trusted ED25519 SSH identity pinned to SHA256:dts8drN74WDQjcE4OsKJ5zozv1oTQ7aLOSeeXLI16HE, verified independently by OPS-027 at the Tencent console. Both manual workflows use Ubuntu 24.04 and `scripts/mira-cloud-pin-tencent.sh` to require a single matching key before authentication. Never bypass strict host-key checking.
- [Real read-only preflight](https://github.com/uichat-mira/mira-cloud/actions/runs/42975664061): verified root on VM-0-17-ubuntu, Ubuntu x86_64, Docker/Compose, existing host Caddy running, available loopback port 34170, approx. 3.6 GiB RAM and 58 GiB disk.
- Existing Alibaba Cloud DEPLOY_* secrets are strictly excluded.

## Runtime topology

cloud.tomzlab.cn → existing host Caddy TLS → React dist directory and /api reverse proxy → 127.0.0.1:34170 → Hono Docker container (isolated DB network plus loopback ingress network) → Docker-only PostgreSQL 16.15.

- PostgreSQL has no host/public port, a persistent Docker volume, and a root-owned secret file under /opt/mira-cloud/secrets. The API image runs non-root with a dedicated supplementary group for secret access.
- Web static releases are immutable directories under `/srv/www/cloud.tomzlab.cn/releases`, with an atomic `current` symlink. The root-owned `/srv/www` parent is mode `0711`: the unprivileged Caddy service can traverse the known path but cannot list the directory.
- Actions verifies the exact protected `prod` commit and produces a **small tracked-source `git archive`** without `.git`, `node_modules` or credentials. It transfers the archive over pinned-host-key SSH/SCP to the VPS, which verifies its SHA-256 before extracting and building. Docker builds the API image on VPS, and a short-lived Node container builds React assets. Docker and pnpm caches are reused across releases. **No Docker image archive crosses SSH/SCP.** The small on-host release bundle is SHA-256 checked before activation.
- Caddy changes are isolated to one managed site import, after backing up the existing configuration and validating it before apply. Prefer the Caddy admin API for hot reload; if the host intentionally does not expose the default admin listener, use a validated `systemctl restart caddy` fallback and require the service to return active. Rollback restores the prior files and applies them through the same guarded strategy. The host globally disables Automatic HTTPS, so the Mira Cloud site explicitly uses `tls force_automate` to request and renew a public certificate for `cloud.tomzlab.cn` without changing other host sites.
- Docker resources and logs are bounded. No Cloud Auth sessions or Cloud Pi tasks are implemented by this deployment.

## Releasing and acceptance

Follow the [two-branch release policy](../engineering/environment.md#promotion). Confirm that the production PR comes from this repository’s `dev` branch and that the Prod Promotion Route job succeeded.

1. After integration checks pass, immediately open the `dev → prod` PR. Review the full diff and require approval, Docs Contract, Engineering Checks, PostgreSQL Integration, Production Package and Mira Gate. Verify the promoted `prod` SHA.
2. Once the release is approved, immediately run [Deploy Mira Cloud to Tencent VPS](../../.github/workflows/tencent-prod-deploy.yml) manually on `prod`. Ordinary pushes do not deploy.
3. Strictly verify the previously trusted SSH identity and root target. Actions checks the immutable `prod` SHA, archives **tracked Git files only** and sends the content-addressed source tarball to the VPS. Verify the tarball's SHA-256 on VPS before extracting and building the API Docker image and Web inside a Node container. Before upgrades, require a logical pg_dump of the existing DB into the private backup folder.
4. Check the on-host release bundle's SHA-256 hashes, start PostgreSQL, apply versioned migrations through a fixed one-off container, start the API, then verify actual HTTP 200 for both /api/v1/health and /api/v1/ready on loopback.
5. Only after API readiness, activate versioned Web and validate/reload host Caddy.
6. Verify the deployed SHA. The read-only preflight compares loopback HTTPS with the current release’s index. For public T5, fetch the exact build’s index over the pinned SSH connection and compare it byte-for-byte to the public HTTPS root. Require HTTP 200 for the root, `/api/v1/health` (alive) and `/api/v1/ready` (ready). Record the deployment run, revision and T5 results. If public access cannot be checked, record it as pending.
7. Exercise the authorized flows that require production. Record expected and observed outcomes separately from infrastructure health. On failure, stop further rollout, assess recovery and verify the resulting live revision.

## Recovery and limitations

- A failed activation attempts to restore the prior Caddy config, Web symlink and API image. It never automatically reverts SQL schema migrations.
- Private on-host pg_dump snapshots protect upgrades but **are not off-host disaster recovery**. Do not collect durable authenticated user data until off-host backup and restore testing are implemented.
- DNS registration, cloud security-group ports 80/443 and public certificate issuance are separate external conditions. Do not open unrelated ports.
- There is no hosted non-production server. Record T4 as unavailable. Infrastructure smoke alone cannot verify a Cloud Auth login, task execution or Cloud Pi result.

## Simplified on-VPS build (2026-11-11)

The first deployment packed a complete Docker image using `docker save | gzip`
on GitHub Actions, then transferred it with SCP to Tencent. The transfer did not
complete before cancellation. That approach has been retired in favor of
**`git clone` + on-host Docker build**, as selected by the maintainer.

GitHub Actions verifies branch/SHA and enters the VPS over pinned SSH. The
initial implementation cloned `prod` on VPS, but a subsequent run failed at
`git clone` due intermittent `github.com` TLS errors from Tencent. The corrected
implementation sends only a checksum-verified `git archive` of the checked-out,
immutable `prod` commit (not the runner `.git` directory or any image archive),
then builds API and Web on the VPS before the same guarded activation, migration
and Caddy flow. This still moves only *source code*, not heavyweight images. The first
pull of Node/Postgres base images and package dependencies can still require
network access and time; later deployments can reuse on-host Docker layers.

### Docker image source (2026-11-11)

The Tencent VPS reached GitHub source but timed out contacting Docker Hub
(`registry-1.docker.io`). Direct probes on the VPS confirmed ECR Public can
serve the exact Docker Official Images manifest for Node 24.19.0 bookworm-slim
and PostgreSQL 16.15 trixie. Production Dockerfile, Compose and Web builder now
refer to the Docker-verified ECR Public repositories with fixed OCI index
digests. This changes image transport only, not Node/PostgreSQL versions, DB
networking, volume ownership, or the release safety gates. A successful manifest
probe is not evidence that layer downloads or deployment have finished.
