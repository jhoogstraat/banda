# Node's active LTS, from upstream: Debian's is past its end of life. Bump it for its security releases.
ARG NODE_VERSION=26.15.1
FROM node:$NODE_VERSION-trixie-slim AS node

# Go cross-compiles: multi-arch builds only emulate the image stages.
FROM --platform=$BUILDPLATFORM golang:1.27.2 AS build
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd cmd
COPY internal internal
COPY gen gen
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /runner ./cmd/runner

# Everything but the runner, which changes with every commit: development and the tests build only this (once per
# version of this file) and put the runner they compile themselves on top. See deploy/dev.sh.
FROM debian:trixie-slim AS base
# Bumping it runs `mise run contract` against the new CLI in CI.
ARG CLAUDE_VERSION=2.1.358
ENV DISABLE_AUTOUPDATER=1
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates curl ripgrep jq make procps python3 libatomic1 \
 && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL https://claude.ai/install.sh | bash -s "$CLAUDE_VERSION" \
 && cp -L /root/.local/bin/claude /usr/local/bin/claude \
 && rm -rf /root/.local /root/.claude /root/.claude.json \
 && claude --version
COPY --from=node /usr/local/bin/node /usr/local/bin/
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && node --version && npm --version && npx --version
# Tools from the repo's mise config live on the home volume.
ARG MISE_VERSION=2026.10.13
ENV MISE_DATA_DIR=/home/banda/.local/share/mise
ENV PATH=$MISE_DATA_DIR/shims:$PATH
RUN curl -fsSL https://mise.run | MISE_VERSION=v$MISE_VERSION MISE_INSTALL_PATH=/usr/local/bin/mise sh \
 && mise --version \
 && echo 'export PATH="$MISE_DATA_DIR/shims:$PATH"' > /etc/profile.d/mise.sh
RUN mkdir -p /etc/claude-code \
 && echo '{"cleanupPeriodDays": 3650}' > /etc/claude-code/managed-settings.json
RUN groupadd -g 1000 banda && useradd -u 1000 -g 1000 -m -d /home/banda banda
USER 1000
WORKDIR /home/banda
ENTRYPOINT ["/usr/local/bin/runner"]

FROM base AS sandbox
COPY --from=build /runner /usr/local/bin/runner

# Test image: what deploy/fakekube needs, and the e2e fixture repos (deploy/e2e-fixtures) in /opt/e2e, which the e2e git
# server serves. deploy/dev.sh adds the runner and the fake claude (deploy/fake-claude); the real one is not in here.
FROM base AS fake
USER root
RUN rm /usr/local/bin/claude \
 && apt-get update && apt-get install -y --no-install-recommends iproute2 nftables && rm -rf /var/lib/apt/lists/*
COPY deploy/e2e-* /usr/local/bin/
RUN e2e-fixtures /opt/e2e && chown -R 1000:1000 /opt/e2e && e2e-gitconfig e2e-git 9418 >/etc/gitconfig
USER 1000
