# Banda

Banda is a web app where a team builds software together with coding agents. Every piece of work is a **thread**: one owner, one [Claude Code](https://code.claude.com) agent and one isolated Kubernetes sandbox with the repository checked out on its own branch. Teammates see each other's threads live, post into them, mention each other, review diffs, fork a thread to try another way and hand work over. Agents see each other too, through Banda's MCP server.

It is built for one team that trusts each other, on a cluster that team runs. Why it exists and how it decides is in [VISION.md](VISION.md).

![A thread with the diff pane](docs/screenshots/thread.png)

## What it does

- **One sandbox per thread.** Each thread gets its own pod with the repo on branch `banda/<id>`, the repo's tools from `mise.toml` and its `.banda/setup.sh`. It sleeps after 30 minutes idle and wakes on the next message.
- **Each person's own Claude.** The unmodified `claude` CLI runs in the sandbox. Each person logs in once with their own subscription, in Claude Code's own login, or adds an API key.
- **Multiplayer.** Everyone reads every thread. On a subscription only you run your agent, and teammates suggest prompts you can use as a draft; on an API key, or in a thread you run on the team's Console account, their requests become cards you approve, unless you trust them. @mentions, chat mode, presence, a team board and a morning brief.
- **Control.** Permission modes (bypass, ask, accept edits, plan) with approval cards, "always allow" rules and the agent's questions as votes. One `/decisions` page for everything waiting on you.
- **Never losing work.** Auto-push after every turn, a push before every suspend, and nothing deleted that isn't on origin.
- **GitHub and GitLab.** Open, review and merge pull and merge requests from the thread, with checks, reviews and the conversation in a tab. The agent reads failing checks and review comments.
- **Forks, races and sub-threads.** Try a prompt 2–4 ways and compare side by side; split work into sub-threads. Agents can spawn and read threads, with limits.
- **Look, don't edit.** The right pane shows the diff (with line comments), the files, a terminal and a browser on the app running in the sandbox.
- **On your phone.** An app for iOS and Android with the same features, native, opened in Expo Go: approve a request, read a diff or start a thread from anywhere ([docs/mobile.md](docs/mobile.md)).
- **Profiles** for people who aren't engineers: Specification, DevOps and Business change how the agent talks and works, not what it may do.

![The Pull request tab](docs/screenshots/pull-request.png)

## Try it on your machine

You need [mise](https://mise.jdx.dev) and either Podman (macOS: `podman machine init --cpus 8 --memory 16384 && podman machine start`) or Docker. Banda creates a [kind](https://kind.sigs.k8s.io) cluster for the sandboxes, Postgres and a local sign-in provider ([Dex](https://dexidp.io)).

```sh
git clone https://github.com/jhoogstraat/banda && cd banda
mise trust && mise install
mise run up
```

The first `up` creates the cluster and builds the sandbox image, which takes several minutes. It then prints a URL (your LAN address; `PUBLIC_HOST=localhost mise run up` keeps it on this machine).

1. Open the URL and sign in as `alice@example.com` with password `password` (`bob` and `carol` exist too, for trying it as a team).
2. Create a thread: type a prompt and pick a repository (or **No repository**).
3. The first thread says "Claude Code is not logged in". Click **Log in to Claude Code**, open the URL shown in the terminal, sign in with your Claude subscription and paste the code back. Your login is kept and shared by all your threads.
4. For private repositories, auto-push and pull requests, set up the GitHub App or a GitLab application in Settings and connect your account ([docs/usage.md](docs/usage.md#the-github-app)), or add a `GIT_TOKEN` secret.

`mise run down` stops it, `mise run up` starts it again. [docs/development.md](docs/development.md) has the rest: Docker instead of Podman, the phone app, the tests.

## Deploy it for your team

You need a Kubernetes cluster whose CNI enforces NetworkPolicy, the [agent-sandbox](https://github.com/kubernetes-sigs/agent-sandbox) controller and an OIDC provider. A Claude Team plan with a linked Console organization fits best: its seats include API credits for threads on the team's account. Each release publishes images for amd64 and arm64 and a Helm chart to GHCR.

```sh
kubectl apply -f https://github.com/kubernetes-sigs/agent-sandbox/releases/download/v1.0.8/sandbox.yaml
helm install banda oci://ghcr.io/jhoogstraat/charts/banda -n banda --create-namespace \
  --set ingress.enabled=true,ingress.className=nginx,ingress.host=banda.example.com,ingress.previewHost=preview.banda.example.com,ingress.tlsSecret=banda-tls \
  --set oidc.issuer=https://login.example.com,oidc.clientSecret=... --set podCIDR=10.42.0.0/16
```

[docs/deployment.md](docs/deployment.md#install) goes step by step: what to have ready, a bundled Dex instead of a provider, Kustomize or a plain manifest instead of Helm, upgrades, and [what to settle before a team relies on it](docs/deployment.md#before-a-team-relies-on-it).

## Before you run it for others

- **You agree to Anthropic's [Commercial Terms](https://www.anthropic.com/legal/commercial-terms).** Running Claude Code in hosted sandboxes requires it, and Banda can't check it. In the EEA and Switzerland people log in with a Team or Enterprise seat or an API key: the Consumer Terms there rule out work use of Pro, Max and Ultra.
- **Everyone uses their own Claude.** A seat or subscription is for one person. On one, only a thread's owner starts turns, and a teammate's `@agent` post is a suggestion the owner may adopt. A teammate's own work belongs in a fork, on their own login. Banda can't tell the two apart, so this stays the team's to respect.
- **Teammates' requests need an API key** or, better, the team's Console account ([set it up](docs/configuration.md#team-console-identity)). A person's private key is as personal as their subscription.
- **We read the terms strictly, but only Anthropic can settle them.** The closest calls are the login code that passes through Banda's terminal, neither logged nor stored, and the login kept on each person's own volume. The quotes, our reading and what stays open are in [the research](docs/research/claude-terms.md).
- **Sandboxes run untrusted code** next to a person's Claude login and secrets. Read the [known risks](PLAN.md#open-risks). Report vulnerabilities as [SECURITY.md](SECURITY.md) says.

## Documentation

| | |
|---|---|
| [VISION.md](VISION.md) | Why Banda exists, who it is for, the principles for deciding |
| [docs/usage.md](docs/usage.md) | Using Banda: threads, teammates, permissions, profiles, preparing a repo, GitHub and GitLab |
| [docs/deployment.md](docs/deployment.md) | Installing, upgrading and running it for a team |
| [docs/configuration.md](docs/configuration.md) | Every setting |
| [docs/mobile.md](docs/mobile.md) | The phone app: what it does and how it is built |
| [docs/development.md](docs/development.md) | The dev loop, tests and UI conventions |
| [PLAN.md](PLAN.md) | The decisions and why, open risks, known limits |
| [todo.md](todo.md) | What is left |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to contribute |

## License

[MIT](LICENSE)
