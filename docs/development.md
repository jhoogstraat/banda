# Development

[AGENTS.md](../AGENTS.md) has the layout and the rules, for people too. Read [VISION.md](../VISION.md) before a design choice.

## Prerequisites

- [mise](https://mise.jdx.dev): `mise install` provides go, node, pnpm, buf, kind, kubectl, helm, podman, jq, actionlint and shellcheck, and Postgres and Dex for the tests. On a Mac those also need Xcode's command line tools (git, python3).
- **Podman** with the default machine (`podman machine init`, at least 8 CPUs and 16 GiB). `mise.toml` points `podman` and `kind` at its root connection.
- **Or Docker** (OrbStack, Docker Desktop): under `[env]` in a `mise.local.toml` set `KIND_EXPERIMENTAL_PROVIDER=docker`, `CONTAINER=docker` and `RUNNER_API_URL=http://host.docker.internal:8787`; with Docker Desktop also `HOST_IP`, the host's address as pods see it. On Linux the first two suffice.

## Dev loop

Everything is a mise task (`mise tasks` lists them), with settings from the environment, e.g. `DEV_AUTH=1 mise run api`.

- **`mise run up`** starts the Podman machine, the kind cluster (agent-sandbox, Postgres on `localhost:5432`, Dex), the web server (`:5173`) and the API (`:8787`). It creates what is missing, prints the URL and can be run again to restart. It serves your LAN address; `PUBLIC_HOST=localhost mise run up` only this machine. Open the address it prints, on this machine too: the sign-in cookie belongs to it. The [README](../README.md#try-it-on-your-machine) has the first steps from there.
- **`mise run image`** after a change to `cmd/runner` or `deploy/sandbox.Dockerfile`, **`mise run gen`** after one to `proto/`.
- **Logs** are in `/tmp/banda-run/`.
- **`mise run clean`** deletes the sandboxes, and their volumes, of threads with a repository nobody touched for `CLEAN_HOURS` (default 24). Without it they stay for days.
- **`mise run down`** stops the servers and the kind node, which starts again within a minute. It happens by itself once for `DEV_IDLE_HOURS` (default 4, 0 is never) no thread changed and no sandbox ran.
- **An API of your own** has to listen on a port in 8700–8999, or sandboxes in the namespace `banda` can't reach it.
- **`mise run deploy`** runs the API in kind instead, from the chart. Reach it with `kubectl --context kind-banda -n banda port-forward svc/banda-api 8787 8788` at `http://localhost:8787`. Run either this or `mise run api`: they share the database. `mise run up` removes it again.
- **A token for all of the dev cluster's threads**, below personal and team secrets: `kubectl create secret generic banda-git -n banda --from-literal=GIT_TOKEN=...`
- **A long thread** to try or measure: `deploy/long-thread.sh [N]` seeds a paused one with N events (default 20000) and prints its id.

**Schema changes** are new files in `internal/store/migrations/`, `NNNN_what.sql` numbered after the last. The API applies each once, in order, in a transaction; one that fails stops the API with its name. Never edit an applied one: fix forward.

## The phone app

[mobile.md](mobile.md) says how it is built. `mise run mobile` starts Metro on the LAN, next to `mise run up`.

- **On a phone** in the same network: install Expo Go and sign in there with the account the CLI uses (`pnpm -C mobile exec expo whoami`, else `expo login`), as Expo Go refuses a development server of any other. Scan Metro's code with the camera, and enter the address `mise run up` printed.
- **In a simulator**: press `i` in Metro, which needs Xcode, or `a` for a running Android emulator, where the Mac is `10.0.2.2`. In Expo Go's developer menu turn **Fast refresh** on, or screens keep old code, and **Tools button** off, or it covers the app's own buttons.
- **Signed in without the browser**: `EXPO_PUBLIC_SESSION='{"server":"http://192.168.0.30:5173","token":"banda_app_…","id":"…","expires":"…"}' mise run mobile`: what `POST /auth/app/token` answers, plus the server. Development builds only.
- **Outside the network**: `pnpm -C mobile start --tunnel`. On Android the tunnel's sign-in address must be in [`APP_REDIRECTS`](configuration.md#sign-in).
- **To publish** what is checked out: `mise run mobile-publish`, signed in to an account that may (`pnpm -C mobile dlx eas-cli login`). Commit first: the update carries the last commit's message. It goes out for iOS and Android. Then open it once in a simulator of each: `exp://u.expo.dev/<project id>?channel-name=production`. The bundle is public to whoever knows that address, so nothing private belongs in an `EXPO_PUBLIC_` variable.
- **Expo's SDK** is upgraded when the stores' Expo Go is, which runs exactly one: `pnpm -C mobile dlx expo install --fix` then picks the versions it bundles.
- **Nothing drives its screens automatically.** Walk through what you changed on iOS and Android, in light and dark, with large text and with the fake agent (`SANDBOX_IMAGE` names a fake sandbox image for `mise run up`).

## Tests

From fast to slow; the first two need no cluster:

| | needs | when |
|---|---|---|
| `mise run test` | nothing | any Go change |
| `mise run e2e` | on a Mac nothing, on Linux three small containers; up in seconds | any behaviour: one spec while working, all before landing |
| `mise run e2e-kind -- --grep @kind` | the kind cluster | sandboxes, the chart, network policies, volumes |

**`mise run test`**: Go unit tests, with a throwaway Postgres: mise's, of the version the chart runs. `TEST_DATABASE_URL` names another. Arguments go to `go test`.

**`FORCE_CONTAINERS=1`** has `mise run test` and `mise run e2e` use containers, as they do by themselves where mise's Postgres or Dex is missing or of another version than the chart's. What the native tests make once, such as a Postgres with the schema to copy, is in `~/.cache/banda`; you can delete it.

**`mise run check`**: all that CI checks without a cluster, side by side, except for the phone app's part, `mise run mobile-check`. Its parts run alone, too: `test`, `vet`, `web-check`, `proto-check`, `chart-check`. The `*.check.ts` files next to the web's and the app's modules are plain node scripts: `node web/src/lib/events.check.ts` runs one.

**`mise run contract`**: the runner against the real `claude` pinned in the sandbox image (`cmd/runner/contract_test.go`), in a container without network, against a scripted Messages API, without a login. Arguments go to the test binary: `mise run contract -test.run Fold`. `CONTRACT_IMAGE` names an image built already. Run it when you change `CLAUDE_VERSION`, how the runner talks to `claude`, or `deploy/fake-claude`. The fake still differs in one thing: its Agent result lacks the CLI's hand-back frame.

**`mise run e2e`**: the end-to-end suite in `web/e2e` ([Playwright](https://playwright.dev)), API and browser tests with a fake agent (`deploy/fake-claude`), without kind.

- **Arguments** go to Playwright: `mise run e2e -- e2e/fork.spec.ts`, `-- -g "race"`, `-- --grep @key` for the main journeys and security guarantees, which CI runs on `main`, on kind. `E2E_WORKERS` sets the parallelism (default the cores on a Mac, half of them with containers, 4 on kind); the whole suite takes about 40 seconds on a Mac, a minute and a half in containers.
- **Each run has a world of its own**, named after the checkout: a cluster, a database, Dex and two APIs. It is deleted afterwards, also when the run is interrupted; the next run of any checkout clears what a killed one left. `E2E_KEEP=1` keeps it until this checkout's next run and prints how to reach it with `kubectl`.
- **Its cluster** is `deploy/fakekube`: the Kubernetes API as far as Banda uses it, with each pod a group of processes. It runs the real API, runner, git and Postgres.
  - **On a Mac** a pod is in a Seatbelt sandbox (`node_darwin.go`) that sees neither your home nor other pods and runs no `claude` but the fake. Its folders are not where its spec mounts them and it shares the Mac's ports. So a test's command in a pod uses the pod's variables (`$HOME`, `$CLAUDE_CONFIG_DIR`, `$BANDA_ID_TOKEN_DIR`) or relative paths, and a server it starts there listens on a `freePort()`.
  - **On Linux** all pods are in one container, each in namespaces of its own. The runner, `fake-claude` and `fakekube` are mounted, so only a change to `deploy/sandbox.Dockerfile` or `deploy/e2e-*` builds an image.
  - **When Banda uses more of Kubernetes**, `fakekube` has to learn it: it answers "not found" for a kind of object it doesn't know, but ignores a field it doesn't know.
- **`mise run e2e-kind`** runs the suite on the kind cluster, in a namespace of the run's own, and adds the tests tagged `@kind`: those that need network policies, storage classes or other real parts of Kubernetes. Tag a test so only if it can't pass without one. `E2E_IMAGE` names a fake image built already (CI).
- **When one fails**, it runs again for its trace, and the run has failed whatever comes of that; on kind the first run has one. `pnpm -C web exec playwright show-report` has the trace and the thread's last events. The API's log is in `/tmp/banda-e2e-<run>/`, each pod's in its `pods/`.
- **How to write one**: arrange through the API, look through roles and accessible names, wait on facts (a status, an event), never on time. Never mock the API; `page.route` only where one failing call is the point. For timing, use the fake agent's directives (hold a turn, crash, echo the prompt), the holdable git origin, or an API of the test's own. A user has at most five tabs open at once: each holds a stream, and a browser opens six connections to a host.
- **Forges** are fakes in `web/e2e/forge.ts`, which answer what a real GitLab CE 19.5.3 answered. They approve consents at once, never say `checking` for mergeability and enforce a project's merge rules only when a test sets `blocked`. Test what the web shows for GitLab with a `gitlab.com` repository: `FORGE_HOSTS=github.com=gitlab` keeps GitHub's URLs, which once hid a header that never showed on a real GitLab.
- **The README's pictures**: `E2E_SCREENSHOTS=1 mise run e2e -- -g "the README"`.

## UI conventions

The web app is a tool people work in: familiar controls, dense, quiet. Reuse `web/src/lib/ui` and the theme tokens in `web/src/routes/layout.css`.

- **Colors** come from the tokens: `success`, `warning`, `info`, `diff-add`, `diff-del` for dots, tints and borders, their `-foreground` for text and icons. Raw Tailwind hues are only for the forges' own merged violet. Code and commands follow the theme; only the Terminal keeps a terminal's colors.
- **`attention` marks what blocks a person, and only that**; `warning` is caution. The words that say so sit on the `marker` (dark on solid yellow; the phone's `Text` has the tone `attention`), in lists, the header and a card's title. A card keeps its neutral border, and its main button is yellow. `attention-dot` is for dots, `attention-surface` with `attention-foreground` for counts, `attention-text` for icons on the page.
- **One icon per concept**, in both apps (Lucide, SF Symbols): a decision or permission is a hand, a plan a clipboard, snooze a moon, an agent sparkles, a race a flag, a hand-off two arrows, files a folder.
- **One word per state**, from `standing` and `doing` in `web/src/lib/projects.ts`: "Waiting for you · Bash", "Working", "Failed".
- **Themes**: Highlighter, the default, is in `:root` and `.dark`, Logbook and Common room under `data-theme`. A new token is set in every theme. A theme's structure uses the `highlighter:`, `logbook:` and `common-room:` variants, not branches in a script. The `marker` is a solid fill because the contrast test reads `background-color`.
- **Text** sits at 4.5:1 or better in every theme and mode. A truncated string gets a `title`. Labels are sentence case at `text-xs`, never tiny tracked capitals.
- **Status** shows as a `StatusDot` and a word. No colored bars on a card's edge.
- **Motion** says something changed, under 300 ms, on named properties (no `transition-all`).
- **Destructive actions** ask through `confirmAction` (`confirm-dialog.svelte`), whose button names the action.
- **Touch**: controls are 36px tall (`pointer-coarse:`). A small inline control takes the `hit` utility; in the chat, where each item clips at its box, `pointer-coarse:` padding.
- **Screen size**: a component fills its container and adapts to that. Only what must know the screen asks `web/src/lib/phone.ts`.
- **Check a change on a phone and in light mode**: the default is dark.
