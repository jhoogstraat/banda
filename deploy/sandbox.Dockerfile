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

# Test image: what deploy/fakekube needs, and the e2e fixture repos in /opt/e2e/<name>.git, which the e2e git server serves:
# plain (a README), setup-fails (its .banda/setup.sh fails), setup-bg (it
# succeeds, leaving a background process), setup-hold (it waits for
# ~/e2e-release/setup) and profiles (its .banda/profiles/spec.md replaces the
# Specification text). Their pre-receive hook can hold a push. A repo URL
# https://github.com/e2e/<name>.git (and gitlab.com's) is the git server's
# <name> too, for what only shows for forge repos (the pull request link, and
# that a push needs a credential: e2e-push). deploy/dev.sh adds the runner and
# the fake claude (deploy/fake-claude); the real one is not in here.
FROM base AS fake
USER root
RUN rm /usr/local/bin/claude \
 && apt-get update && apt-get install -y --no-install-recommends iproute2 nftables && rm -rf /var/lib/apt/lists/*
COPY deploy/e2e-push /usr/local/bin/
COPY deploy/e2e-pre-receive /opt/e2e/pre-receive
RUN repo() { git init -q -b main /tmp/$1 && mkdir -p /tmp/$1/.banda/profiles && printf "$2" > /tmp/$1/.banda/$3 \
   && git -C /tmp/$1 add -A && git -C /tmp/$1 -c user.name=e2e -c user.email=e2e@localhost commit -qm init \
   && git clone -q --bare /tmp/$1 /opt/e2e/$1.git && rm -rf /tmp/$1 && cp /opt/e2e/pre-receive /opt/e2e/$1.git/hooks/; } \
 && repo plain 'Hello World!\n' ../README \
 && repo setup-fails 'echo "setup sees $E2E_SECRET"\nexit 7\n' setup.sh \
 && repo setup-bg 'sleep 600 &\necho setup-bg-done\n' setup.sh \
 && repo setup-hold 'until [ -e ~/e2e-release/setup ]; do sleep 0.2; done\n' setup.sh \
 && repo profiles 'Spec as the e2e repo wants it\nAsk about the weather first.\n' profiles/spec.md \
 && chown -R 1000:1000 /opt/e2e \
 && git config --system protocol.ext.allow always \
 && for host in github.com gitlab.com; do \
      git config --system --add url.git://e2e-git/.insteadOf https://$host/e2e/ \
      && git config --system "url.ext::e2e-push $host %G/.pushInsteadOf" https://$host/e2e/ || exit; done
USER 1000
