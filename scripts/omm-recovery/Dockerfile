# Pass the immutable release's already-built API image. Keep the newer
# trixie glibc for PostgreSQL and bring the bookworm Node binary to it.
ARG API_IMAGE=mira-cloud-api:ci-smoke
FROM ${API_IMAGE} AS runtime
FROM public.ecr.aws/docker/library/postgres:16.15-trixie@sha256:f9a7b9ebf6f56201f949db745e47bc423c0f0f8294bafe991cc10bf74b029657
WORKDIR /recovery
COPY --from=runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=runtime /app/ /recovery/apps/api/
COPY scripts/omm-recovery/ scripts/omm-recovery/
RUN mkdir packages && ln -s ../apps/api/node_modules/@mira-cloud/omm-runtime packages/omm-runtime && \
    command -v gosu && pg_restore --version && \
    node --input-type=module -e "import {DatabaseSync} from 'node:sqlite'; if(!DatabaseSync.prototype.serialize)process.exit(1); await import('./scripts/omm-recovery/rehearse-sample.mjs')"
ENTRYPOINT ["/bin/bash","scripts/omm-recovery/container.sh"]
CMD ["help"]
