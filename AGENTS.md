# Banda

A web app where a team builds software together with coding agents. Each thread is one owner, one Claude Code agent and one isolated Kubernetes sandbox with the repo checked out on its own branch. Teammates browse each other's threads, post into them and mention each other. An internal tool for one team, never sold.

Each fact has one home, and the others link to it. Update it with your change, in short sentences and without history, which git has:

- [VISION.md](VISION.md): why Banda exists and the principles for deciding anything not settled yet. Read it before a design choice.
- [PLAN.md](PLAN.md): each decision, why, and what was turned down; open risks and known limits. How something works belongs in the code's comments.
- [docs/usage.md](docs/usage.md): using Banda. [docs/configuration.md](docs/configuration.md): every setting. [docs/deployment.md](docs/deployment.md): installing, upgrading (what a person must do for a release goes under "Upgrade") and running it.
- [docs/development.md](docs/development.md): the dev loop, how tests are run and written, UI conventions. [docs/mobile.md](docs/mobile.md): the phone app's specification.
- [todo.md](todo.md): what is left. [README.md](README.md): the pitch and the quick start.

When you notice an inefficiency or make a mistake that a clearer instruction would have prevented, improve this file (or the relevant skill or doc) right away so it doesn't happen again.

## Layout

- `cmd/api`: Go API (Connect RPC, OIDC sign-in, MCP at `/mcp`). `internal/` holds its packages: `api`, `thread` (state machine), `sandbox` (agent-sandbox pods), `store` (Postgres), `identity` (the workload identity issuer), `wire` (what the API and the runner share about their messages; its `Contract` goes up with a change that an older runner would misunderstand).
- `cmd/runner`: runs inside each sandbox pod, drives the unmodified `claude` CLI and calls back to the API.
- `proto/` → `gen/` via `mise run gen` (buf). Don't edit `gen/`.
- `web/`: SvelteKit static SPA (Svelte 5, Tailwind, pnpm); `src/lib/ui` holds the building blocks (button, dialog, menu, picker, …), `src/lib/chat` the conversation.
- `mobile/`: the app for iOS and Android, Expo Router in Expo Go, sharing the web's plain modules as `@web/*` (which stay free of Svelte and the DOM). [docs/mobile.md](docs/mobile.md) is its specification.
- `deploy/`: the Helm chart (`helm/banda`, the one source of the manifests) and Kustomize on top (`kustomize/`; `kind/values.yaml` are the dev values), kind config, Dockerfiles, `dev.sh` (local stack and the e2e worlds), `fakekube` (the small stand-in for a cluster that `mise run e2e` uses), `check-shared-storage.sh` (whether a StorageClass can hold logins used from several nodes), `fake-claude` (the e2e agent).
- `web/e2e/`: the end-to-end suite (Playwright): `fixtures.ts` is the harness, one spec file per domain.

## Environment

- Tools come from [mise](https://mise.jdx.dev) (`mise.toml`): go, node, pnpm, buf, kind, kubectl, helm, podman, jq, actionlint, shellcheck, and the chart's Postgres and Dex for the tests: raise their versions together with the chart's. Inside the repo they're on `PATH` once mise is activated; otherwise prefix `mise exec --`. There is no Makefile: every command is a mise task (`mise tasks` lists them, settings come from env vars), so run those rather than retyping their commands.
- Containers run in Podman, not Docker. On macOS Podman runs one Linux VM at a time; Banda shares `podman-machine-default` with other projects, so never stop it. mise sets `CONTAINER_CONNECTION=podman-machine-default-root` and `KIND_EXPERIMENTAL_PROVIDER=podman`, so `podman` and `kind` target it. The user has other machines with their own containers: never stop them without asking.
- The kind cluster `banda` (kubectl context `kind-banda`) runs the agent-sandbox controller, Postgres and Dex. The API and web dev servers run on the Mac; sandbox pods reach the API as `host.containers.internal`. A second kind cluster gets a kubeconfig of its own (`kind create cluster --kubeconfig <file>`): the default context is shared with everything else on the Mac.
- The VM is shared, so leave nothing running that you don't use. The kind node is only for looking at the app (`mise run up`) and for `mise run e2e-kind`; `mise run test` and, on a Mac, `mise run e2e` need neither it nor the VM. End with `mise run down`. A new container gets `--rm`, a memory and a CPU limit; never load an image into kind per run.
- Start, restart and check the stack with `mise run up` / `down`; see the `run-locally` skill.
- Never run the real `claude` binary for tests: on the Mac it finds the user's personal subscription in the keychain. The one exception is `mise run contract`: the pinned `claude` inside the sandbox image, in a container with `--network none`, a throwaway `ANTHROPIC_API_KEY`, an empty `CLAUDE_CONFIG_DIR` and `ANTHROPIC_BASE_URL` at a fake Messages API in the same container. Never loosen any of these, run it on the Mac or with a real login. The end-to-end suite uses a fake agent.

- Security: sandboxes are untrusted and get only short-lived, narrowly scoped credentials minted by the API (VISION.md principle 2); long-lived keys never enter a pod, and secret values never reach Postgres, logs or the browser.

## Checks

What each one needs and how to write tests is in [docs/development.md](docs/development.md#tests).

- `mise run test`: Go unit tests. They never reach the real home: the runner rewrites git config where it runs, so `TestMain` in `cmd/runner/main_test.go` gives that package a temporary HOME; code elsewhere that writes under HOME needs the same.
- `mise run check`: everything CI checks without a cluster, except the phone app's `mise run mobile-check`. Its parts run alone, too: `test`, `vet`, `web-check`, `proto-check` and `chart-check` (the chart and Kustomize overlays).
- `mise run e2e`: the end-to-end suite (API and browser) in a small world of its own, up in seconds, without kind: on a Mac native processes, elsewhere or with `FORCE_CONTAINERS=1` three small containers. This is the inner loop: `mise run e2e -- e2e/permissions.spec.ts` runs one file, `-- -g "<title>"` matching tests, `-- --grep @key` the main journeys and security guarantees. Checkouts can run it side by side. A bug fix comes with an e2e test that fails before it; a known bug not fixed yet is reproduced in its spec as `test.fail()`.
- `mise run e2e-kind`: the same suite on the kind cluster, slower and heavy on the shared VM. Run it with `-- --grep @kind` when you change what only a real cluster shows: `internal/sandbox`, the chart, network policies, volumes, `deploy/kind.yaml`. The whole suite there only when you doubt `fakekube`, one checkout at a time (`pgrep -fl 'dev.sh e2e-kind'`).
- `mise run contract`: the runner against the real pinned CLI. Run it when you change how the runner talks to `claude`, `deploy/fake-claude` or `CLAUDE_VERSION`, and make the fake follow what it finds.
- CI (`.github/workflows`) runs the checks on pull requests and on `main`, the `@key` e2e tests, on kind, only on `main`; a `v*` tag releases images and the chart. CI starts without any `node_modules`: run the task of a new or changed job in a clean clone first (`git clone . <dir>`), because this checkout hides what the task forgets to install.

## Git

- Once a goal is defined and its result approved, the work ends when it is merged on `main` and tested: land it and see CI pass, don't stop at an uncommitted or unmerged result.
- The remote is `github.com/jhoogstraat/banda` (public). Pushing to `main` is fine once your changes are squashed into a single commit with a message that says what changed and why, or squash-merge a pull request. Test locally first (`mise run check`, the whole `mise run e2e`, and `mise run e2e-kind -- --grep @kind` for what only a real cluster shows); CI then runs on `main`, and a failure there is fixed forward. Never force-push `main`, and don't create tags: a `v*` tag publishes a release.
