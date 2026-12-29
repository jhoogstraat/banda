# To do

What is left before Banda runs fully, measured against "What done looks like" in [VISION.md](VISION.md). What Banda does and its known limits are in [PLAN.md](PLAN.md). Finished items leave this file; git keeps the history.

## Where we are

1.1.0 is released and in production. Everything v1 needs is built and covered by the e2e suite with a fake agent. Open is what those tests can't show: that the real thing behaves like the fakes. The boxes below are what nobody has written down as seen for real. Tick off what production has shown since. No new features until real use asks for one.

| Vision goal | Left |
|---|---|
| 1. SSO, Claude login once, works on real repos | Sections 1 and 3 |
| 2. Easier than local terminals | A week of real use |
| 3. Never loses work, no manual cleanup | |
| 4. Team habits: mentions, reviews, forks, handoffs | |
| 5. A non-engineer gets work done | Try the profiles with one |
| 6. One person installs it from one page | Section 2 |

## 1. Real use (a person; agents fix)

A week of real work, ideally Banda building Banda. Each annoyance becomes a failing e2e test and a fix within a day.

- [ ] A thread on a real repo, logged in to Claude Code with your own account; check the login survives a suspend and resume, and is shared by a second thread.
- [ ] Set up the GitHub App from Settings and connect (or add a `GIT_TOKEN` secret); check a real turn auto-pushes the branch and the Push button turns into "Create a pull request".
- [ ] Pull requests on github.com: create, checks from GitHub Actions, a review, a merge; check the token scopes in [docs/usage.md](docs/usage.md#tokens-instead-of-an-app) are enough and no more.
- [ ] The Banda MCP tools with a real model (the contract test calls a stub with their names).
- [ ] A thread on the team's Console identity against the real Console ([setup](docs/configuration.md#team-console-identity)): a first turn, the balance of a linked Team plan's credits after it (Anthropic's page names API keys only), a restart within 5 minutes, and a token past its first refresh.
- [ ] A second person posts, mentions, suggests a prompt, requests a turn (the owner on an API key) and forks; a handoff to them, with their own Claude login.
- [ ] A repo with `.banda/setup.sh` and a dev server: the Browser tab and HMR. With background tasks off, Bash has no `run_in_background`, but a server started with `&` survives the turn (`TestContractDevServer`). Left for a real model: does it use `&` on the first try, and does it redirect the log to a file it can read? If it doesn't, add one line to the runner's system prompt rather than turning background tasks back on.
- [ ] When you hit a Claude usage limit, save `kubectl -n banda logs t-<thread> | grep rate_limit_event` before the pod suspends (30 min idle): the shape the usage limit feature below waits for.
- [ ] Web push for real, with Settings' "Send a test notification" and a real alert each, over https: Chrome on the Mac, Firefox, Chrome on Android (notifications while the page is open too: `new Notification` throws there), and an iPhone with Banda added to the Home Screen, including signing in inside it. Click each: the open Banda goes to the thread. Check Apple accepts `PUBLIC_URL` as the VAPID subject, the push hosts in `pushHosts` (internal/api/webpush.go) are the ones real subscriptions name, and an iPhone doesn't drop its subscription when an alert for the page on screen is shown and closed.
- [ ] The phone app on a real iPhone (so far only simulators): sign in, camera, dictation, the terminal's keyboard, notifications while it runs, and coming back after an hour in the background.
- [ ] Push to the phone app for real: `EXPO_PUSH=1`, a device in Expo Go with the published app, `PushTest` and a real alert each while the app is closed; check that a second alert about a thread replaces the first.
- [ ] Use it for a week; write down what's annoying.

Until the week ends:

- **Add** only what turns a signal the real CLI already sends into honest state (principles 6 and 7), with a contract test. One waits: usage limits. Each person has one limit, shared by all their threads and spent faster in Banda than in a terminal, since that's the point. Show the reset time once per person (the board, their threads), hold queued prompts, races and sub-threads, resume when the limit resets, and let a teammate carry on in a fork on their own login. It is blocked: the pinned CLI reads the limit's reset only when signed in to claude.ai, so a contract run (API key, by design) sees no reset ([research](docs/research/claude-headless.md#failures), `TestContractUsageLimit`). Meanwhile the turn ends with the CLI's own limit text as its error, and the runner logs each `rate_limit_event` to the pod's log.
- **Freeze** the forges: no new forge feature until github.com is verified.
- **Cut** after the week whatever nobody used. Candidates: the Pull request tab's conversation and merging (the forge's page is one click away), person pages beside the board's columns, and whichever of the five "what needs me" views (Needs input, Decisions, the board's Needs them, the morning brief, notifications) nobody opens.

## 2. The team cluster (agents rehearse, a person runs it)

Done when one page, [Install](docs/deployment.md#install), takes an empty cluster to a signed-in team (vision goal 6).

- [ ] A cluster dedicated to Banda, separate from production, with a CNI that enforces NetworkPolicy and its pod network in the chart's `podCIDR`.
- [ ] Follow "Install" on it, with a real identity provider and TLS.
- [ ] Ingress: a quiet thread page stays connected for minutes behind the team's controller.
- [ ] `SANDBOX_EGRESS_ALLOW` for the private networks agents need (git host, staging); a read-only kubeconfig as a team secret for DevOps, or better a kubeconfig with `tokenFile` and workload identity (the team secret `KUBECONFIG_YAML`, the Kubernetes recipe in Settings).
- [ ] Workload identity on Banda's real https address, then the AWS and Google Cloud recipes against real accounts, and Vault itself (only OpenBao ran).
- [ ] Monitoring: the chart's ServiceMonitor and PrometheusRule against the team's Prometheus, and `BandaVolumeFull` on the team's storage.
- [ ] On more than one node: a StorageClass that passes `deploy/check-shared-storage.sh` as `sandboxes.claudeVolumeStorageClass`, before anyone logs in ([Shared Claude volumes](docs/deployment.md#shared-claude-volumes)). Then the part no test may do: one real login used from two nodes past a token refresh (about 8 hours after the login), with both threads still logged in afterwards.
- [ ] Sizing: measure a real model's turn. [Sizing](docs/deployment.md#sizing) comes from builds with the fake agent.
- [ ] Still unrehearsed anywhere: Cilium, amd64 nodes, a cloud load balancer or hostNetwork controller, preview bodies over 1 MiB, Infisical's CA field and a key rotation against it.

## 3. Forges beyond what has run

- [ ] The GitHub App against github.com and a GitHub Enterprise Server: the manifest flow, installing, connecting, token expiry and refresh, pushes touching `.github/workflows`.
- [ ] The GitLab application against gitlab.com. Unchecked on any GitLab so far: two consents from different accounts, the 10-minute sweep of abandoned flows, `glab` with `GITLAB_TOKEN`, the admin's Trusted checkbox, `SSL_CERT_FILE` on a Linux API.

## 4. The public repository (a person with admin rights)

- [ ] Private vulnerability reporting is on (SECURITY.md points to it).
- [ ] The GHCR packages `banda-api`, `banda-sandbox` and `charts/banda` are public (GHCR creates them private), and `helm install` from the README works on a fresh cluster.
- [ ] `deploy/kustomize/example` names the images of the latest release.

## Later

- [ ] Several API restarts in a row can leave a thread showing `awaiting_input` with no runner for up to 5 minutes; it recovers by itself.

On hold until real use asks for them: several API replicas (Postgres `LISTEN/NOTIFY` fan-out, with the in-memory "suspend after the turn" moved to the database), webhooks, per-thread preview origins (need wildcard DNS), waking a parent that is starting or errored, accepting a handoff during the briefing, free replies and option previews on permission prompts, and other harnesses, only after checking their terms.
