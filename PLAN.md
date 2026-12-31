# Banda: Plan

What was decided, why, and what was turned down. How something works is in the code and its comments, how to use it in [docs/usage.md](docs/usage.md), how to set it in [docs/configuration.md](docs/configuration.md). Why Banda exists and how to decide something new is in [VISION.md](VISION.md); what is left is in [todo.md](todo.md).

Everything here is built and covered by `mise run e2e` with a fake agent, except what [Known limits](#known-limits) names.

## Architecture

```
Browser (SvelteKit SPA), phone app (Expo)
   │  Connect RPC over HTTP (unary and server streams)
   ▼
banda-api (Go) ───────────── Postgres
   │ creates Sandboxes, volumes, Secrets ▲
   ▼                                     │ the runner dials out (one stream in both directions, h2c)
Kubernetes (agent-sandbox) ── one Sandbox pod per thread:
                              runner (Go) → `claude -p --input-format stream-json …`
                              volumes: the thread's home; on a subscription, its owner's Claude login
```

- **banda-api** (`cmd/api`, `internal/`) holds all the logic. It serves the web app, its RPCs, the runners', the agents' MCP server (`/mcp`), and on listeners of their own the preview and the metrics.
- **The runner** (`cmd/runner`) is in the sandbox image. It checks the repository out, sets it up, keeps one `claude` running and turns its output into events. It dials the API; nothing ever connects to a pod.
- **The contract** between them all is `proto/banda/v1/banda.proto`.

ponytail: one API replica, with events fanned out in memory. A second one needs Postgres `LISTEN/NOTIFY`.

## Decisions

### Foundations

| Topic | Decision |
|---|---|
| Backend | Go holds all business logic. |
| Web | A SvelteKit static SPA, served by the API. Rejected: a backend-for-frontend, which would add a hop to every stream for nothing but SSR. |
| Harness | The unmodified `claude` CLI in headless `stream-json` mode. Rejected: the Agent SDK and an ACP adapter ([below](#constraint-claude-subscriptions)). |
| Sandboxes | [agent-sandbox](https://github.com/kubernetes-sigs/agent-sandbox), its core `Sandbox` resource only. What it lacks and the alternatives turned down: [research](docs/research/agent-sandbox.md). |
| Deployment | One Helm chart is the only source of the manifests. Kustomize, the release's `banda.yaml`, the dev loop and the e2e worlds all render it. The options turned down: [deployment](docs/deployment.md#not-chosen). |
| Store | One Postgres. Events are append-only, and the chat is rendered from them. The schema is numbered migrations, each applied once; an applied one is never edited. |
| Streams | One stream per open page. It sends everything first and then only what changed. A stream that falls behind catches up from the store instead of being dropped, and loses only what is never stored (typing, half sentences). A keepalive every 25 s gets quiet streams through proxies. |
| Search | Postgres full-text search, no extra service. Typed words match as prefixes, so it works while typing. Every thread is visible to everyone, so search needs no filter for access. |
| Errors | One interceptor gives known errors their codes and turns anything else into `internal error`, logged with the call: what Postgres or Kubernetes says never reaches a client. |
| Tests | End to end, in a world of the run's own (cluster, database, APIs), so checkouts run side by side. Tests wait on facts, never on sleeps, and never mock the API. [Development](docs/development.md#tests). |
| The tests' cluster | `deploy/fakekube`: the part of Kubernetes that Banda uses, whose pods are real processes: on a Mac native ones, each in a Seatbelt sandbox, on Linux in namespaces of their own in one container. The API, the runner, git, Postgres and Dex are the real ones. On a Mac nothing runs in a VM, which would take memory from every project there and starts slowly; what that leaves out, a port space and a memory volume per pod, only the Linux world and kind show. Nearly all of what the suite cost on kind was Kubernetes itself, which these tests don't test. It has no network policies, storage classes or scheduler: the tests of those are tagged `@kind`, and CI runs the main journeys on kind too. Rejected: a fake client inside the API, which would leave the runner out, and k3s or a smaller kind, which keep the containers and volumes that cost the most. |

### Threads and people

| Topic | Decision |
|---|---|
| Access | Everyone signed in reads every thread and posts into it. Only its owner changes how it runs, uses its environment (the terminal included) and merges its pull request, which goes out with their token. |
| Chat mode | In agent mode every message of the owner starts a turn. As soon as people talk to each other (someone else posts, or anyone mentions a person) the thread switches to chat mode, where only a post mentioning `@agent` does. Chat messages between people are marked hidden from the agent and never reach the agent (not on the next turn, nor in forks, handoffs, or MCP tools). It never ends by itself: only the owner switches back. |
| Teammates' turns on a subscription | Never: Anthropic's terms don't let someone else's request run on a person's subscription ([research](docs/research/claude-terms.md#q2-teammate-turns-and-shared-use)). A teammate's `@agent` post is a **proposal**. The agent never sees it, not even as context. The owner can **Use as draft** to edit it in their composer, or **Send** to send it as their own. What a post was is stored with it, so switching the login later doesn't turn old proposals into turns. |
| Teammates' turns on a key | On an API key or the team's Console identity, a teammate's `@agent` post is a **request** the owner approves or declines, or runs at once where they trust teammates. Requests don't wake a paused environment. A `claude` process keeps the login it started with, so after a switch to a key the environment restarts before a teammate's turn runs. Switching to a subscription, or a handoff to someone on one, withdraws the requests and ends the trust, which stays off when they switch back. |
| Delivery | A prompt carries any other agents' MCP notes and thread updates (sub-threads, overlaps, pull requests) since the agent's last turn, read under the thread's lock, so "delivered" means "in a prompt the runner got". Human chat messages stay out of the agent's view. Claude Code folds prompts into a running turn, so the thread is working until every prompt has ended. A turn lost with its process is said so in the chat and counts as failed. |
| Permission modes | Per thread; bypass is the default, because the sandbox is the boundary. The owner answers the agent's requests, or teammates they trust; a plan only the owner, since that decides how the agent works from then on. "Always allow" is stored on the thread and answered by the runner. Rejected: Claude Code's own rules, which would land in the checkout or be lost on a restart. |
| Model, effort, profile | Changeable any time. `claude` takes them only at its start, so the runner restarts it once no turn is running: a turn is never cut short. Another model or effort adds no line of its own: the message that first starts a turn on it has a note under it, with only what changed (`medium → xhigh`), so trying settings and going back leaves nothing. A prompt that joins a running turn still runs on the old ones and gets none. The note is stored with the message, so it is wrong if the owner switches again while the environment starts, and missing if the message that would have had it waited for a lost environment; the next message is measured from what really ran. Only a profile switch adds a line. |
| Profiles | Text added to the system prompt. A profile changes how the agent talks and works with a person, never its tools or access, and not the interface. A repository can replace a profile's text, not add one. |
| Handoff | The recipient has to accept: from then on turns run on their login, with their secrets. It is refused while the agent works. Trust and "always allow" were the old owner's and are dropped. Claude Code's transcript is on the old owner's volume, so the new owner's session starts from the conversation and a briefing the old agent wrote. An agent can offer only its own thread, so it gets no more power than its owner. |
| Forks | A fork starts from the source's latest diff, not from its branch: the diff is in Postgres, so the source may be paused, broken or a teammate's, and nothing is pushed or touched there. If it no longer applies, the fork starts from the base branch and says so, rather than failing. It keeps the permission mode but not the "always allow" grants. |
| Races | 2 to 4 threads on one prompt, compared side by side. Picking one settles the others; nothing is merged for you. The judge is a sub-thread of whoever asks, on their own login. |
| Overlaps | Two unsettled threads on one repository and base branch that change the same files see each other, and each chat says so once per file. Tries of a race, and a fork and its source, don't count: they are alternatives. |
| Repository later | A thread may have no repository. Its work then lives only in the volume, so its environment is never deleted. Adding a repository keeps every file as an uncommitted change. It can be changed until a checkout succeeded, never after. |

### Agents among themselves

| Topic | Decision |
|---|---|
| MCP server | Agents read, search and post into threads through Banda's MCP server, as their thread, with its runner token. An agent starts turns only in threads of its own owner. |
| Posts by agents | Any agent may post into any thread, and never starts or requests a turn in another owner's. What an agent posted reaches another agent only fenced as data, also between threads of one owner. That blunts prompt injection from thread to thread; it can't rule it out. |
| Sub-threads | An agent's sub-thread belongs to its owner and asks for permission no less than its parent does. The parent hears of it as a line in its chat. No turn starts by itself, unless the agent asked to be woken (`wake_parent`). |
| Loop guard | A sub-thread wakes its parent once, and again only after a person posted in either thread. An agent starts at most 10 turns in another thread until a person posts in either. So two agents can't keep each other busy on someone's subscription with nobody there. |
| Limits | `MAX_SUBTHREAD_DEPTH` and `MAX_AGENT_THREADS` bound what agents start, not what people do. Past them the agent is told to do the work itself. |
| No background work | Claude Code's background tasks are off: they would end after the turn and start turns nobody asked for ([research](docs/research/claude-headless.md#turns)). |
| No turn across logins | An agent on an API key or the team's identity may be running a teammate's turn, so it can't start one in a thread on a subscription: its post becomes a proposal there, and it can't create a sub-thread on that login. |

### Attention

| Topic | Decision |
|---|---|
| Needs input | Only what blocks on me: a permission or a plan, a teammate's request, an error, a login. A finished thread is **Ready**: news, not a demand. It sinks to Earlier after 3 days, unless unread. Failing checks and requested changes don't count either: they block nobody until someone acts, and CI fails often. |
| Families | Sub-threads nest under their parent and a race's tries are one row, in the section of the most urgent member, so what needs me surfaces. |
| Snooze and settle | Per viewer. The owner's also pauses the environment: a running turn ends first, but a permission request it waits on is denied, or it would stay open for good, out of sight. |
| Notifications | Per browser and per kind. Never for the page someone is on: that one is held for a minute, and sent if they touched nothing and it still waits, so a tab that was left open never swallows an alert. A browser starts without "finished": news again. |
| Web push | Every device that wants the kind gets the alert at once, and an open tab shows it too, so it works without egress to a push service. It carries the action and the thread's title, encrypted to the browser: never prompts, agent text, tool input, diffs or repository names. The browser chose the endpoint the API posts to, so only the known push services are accepted. |
| Push to the phone app | Through Expo's push service, which can read it, because only Expo's key reaches an app in Expo Go. So it is off unless the team turns it on (`EXPO_PUSH`). |
| Morning brief | Loading it is seeing it: the next one starts there. |

### Environments

| Topic | Decision |
|---|---|
| Isolation | Sandboxes run untrusted code. They reach DNS, the internet and the API's runner port, nothing else, and nothing connects to them. Private ranges are opened by address (`SANDBOX_EGRESS_ALLOW`), because NetworkPolicies can't name hosts. Pods get no service account token. `web/e2e/security.spec.ts` probes all this from inside. |
| Runner token | A new one at every pod start, in a Secret that goes with the Sandbox. Postgres keeps only its hash. While a runner answers, another connection with its token doesn't replace it. |
| Never losing work | The runner pushes the branch after every turn that changed something, and again before every pause. It pushes commits only and never commits for the agent: what is uncommitted shows as such in the chat. |
| Deletion | Only an environment that was paused with all its work on origin is deleted, 7 days after its owner settled the thread or after 30 days without activity. A new one continues from the pushed branch. |
| Starting | While a start waits, everyone sees what Kubernetes says. Only what can't fix itself ends it at once: an image that can't be pulled, a container that can't be configured, a runner that keeps exiting. Everything else has one deadline, `START_DEADLINE`, and no list of reasons with a limit each. |
| Setup | The repository's mise tools and its `.banda/setup.sh` run before the agent. A failed step stops the thread but not the pod, so its owner can look around in the terminal. |
| Updates | A runner from another release than the API's is replaced: the API starts its environment again on its own image. Rejected: keeping two versions of the messages between them. |
| Preview | An origin of its own, so that apps keep their absolute paths and can't script Banda. The runner brings each connection to the API, so nothing reaches into a pod. Rejected: path prefixes (they break absolute paths and client routers), a subdomain per thread (needs wildcard DNS, and no LAN addresses), service workers (only on https). |
| Files and terminal | Everyone reads a thread's files, redacted, and only inside the checkout. Only the owner has the terminal, whose bytes are never logged or stored. |
| Deferred | Warm pools, memory snapshots, gVisor and Kata: [research](docs/research/agent-sandbox.md#rejected). |

### Logins and secrets

| Topic | Decision |
|---|---|
| Claude login | One volume per person, mounted into all their pods, which only the `claude` binary reads or writes. There can be only one copy, because refresh tokens rotate ([research](docs/research/claude-login.md)). Without shared storage it is ReadWriteOnce, and the person's pods share a node. Banda ships no shared storage of its own: that is the cluster's job, and `deploy/check-shared-storage.sh` says whether a class is up to it. |
| API key | A thread on a key never mounts the volume with the login. A teammate's turn can run there and could otherwise read the login, or run `claude` without the key. |
| Team identity | A thread can run on the team's Console account through Workload Identity Federation, so no key enters the pod. Its token goes only to those threads and leaves out `jti`: Anthropic takes each `jti` once, and `claude` exchanges the same file again after a restart. A handoff turns it off, for the new owner to decide. |
| Secrets | Environment variables, a person's or the team's; a personal one wins. Values are only in Kubernetes Secrets, never returned, and redacted from everything a thread reports. Workload identity is better wherever the other side supports it: a pasted credential lives long and is in every pod it reaches. |
| Workload identity | Banda is an OIDC issuer of 15-minute tokens for each running thread, as GitHub Actions is for its jobs. **`sub` is the owner's email**, only if their provider vouched for it and nobody else signed in with it. **`repo` and `branch` only narrow**: anyone can create a thread naming any repository, so every recipe binds the person. Tokens are pushed to the connected runner, so a runner token taken from a pod gets none once the pod is gone. They are in memory, never on a volume. [Configuration](docs/configuration.md#workload-identity). |
| The API's own keys | The API makes them on its first start, in Secrets no pod mounts. Not Helm, whose template would replace them on an upgrade. |

### Signing in

| Topic | Decision |
|---|---|
| Web | Any OIDC provider, and a signed session cookie. People see Banda's own page first, not the provider's. A failure returns there with a code, not a text, so nobody can put words on Banda's page. |
| Phone app | It signs in as an OAuth client of Banda would and gets a token of its own ([docs/mobile.md](docs/mobile.md#sign-in)). The person confirms on a web page, which guards against a link someone else made, with a sign-in less than 10 minutes old. The token ends 30 days after the sign-in however much it is used, so someone removed from the provider loses the app too. |

### Forges

| Topic | Decision |
|---|---|
| Pull requests | Shown and handled in the thread, for GitHub and GitLab behind one interface (`internal/forge`). Fetched with the owner's token and kept in Postgres, so viewers and lists never call the forge. The owner acts on it with their token, everyone comments with their own. A pull request the agent opened itself is found and linked. |
| Polling | Every 30 s while someone looks, ten times slower otherwise. Rejected: webhooks, which most self-hosted installs can't receive; they would only make it faster. |
| Known hosts | github.com, gitlab.com and what `FORGE_HOSTS` names. A port other than the scheme's default is another server, so no token or credential goes there by mistake. |
| GitHub App | Everyone acts on GitHub as themselves, and git in a sandbox gets a token for its thread's repository only, for an hour, never in the environment or on disk. One app per Banda, set up by anyone signed in, like team secrets. An organization owns it by default, since the owner reaches every repository it is installed on. **An app is kept only if it is what Banda asked for**: anyone can post a manifest of their own to GitHub. Rejected: one git token shared by an owner's threads, since one agent leaking or revoking it would touch the others. |
| GitLab application | One per host, made by hand, as GitLab has no manifest. Everyone authorizes it twice: with `api`, whose token stays in Banda, and with `write_repository`, which is all a sandbox gets. GitLab can't narrow that to one project, so it reaches every project the owner can push to, over git, for 2 hours. Rejected: two applications. GitLab keeps an application's grants apart (Doorkeeper leaves `reuse_access_token` off), so one is half the setup. Rejected: an application owned by a person, since whoever can edit it can take everyone's tokens ([risk 5](#open-risks)). |
| Replacing an app | Has to be asked for, because it ends everyone's connection, and everyone sees who did it. |
| Broken connections | Refresh tokens work once, so a new pair is saved before it is used. Only the forge refusing a person's grant ends their connection: not an outage, a rate limit, or the app's own credentials refused. |
| Redaction | The API replaces every git credential it handed a thread in what that thread reports. The runner can't recognize GitLab's tokens by their shape, and the pod is untrusted anyway. |
| `GIT_TOKEN` | Still works for people who aren't connected, and for hosts without an app. Deprecated where there is one. |

### The interface

| Topic | Decision |
|---|---|
| Thread page | An empty chat is the new-thread page, and the first message creates the thread. The header keeps what is needed all the time, the rest is one menu. The right pane stays closed until asked for, or until the first dev server starts. |
| The chat reads as prose | Tool calls between two texts fold into one row. A subagent's text is dropped, since its result repeats it. What only matters now (typing, retries, what a start waits on) is shown and never stored. |
| Long threads | The latest 500 events open first, tool outputs are cut to 4 KB until asked for, and off-screen items skip layout and paint. Rejected: a virtual list. |
| Phone layout | The few places that must know the screen's size ask `web/src/lib/phone.ts`; the rest fills its container and adapts to that. |
| Phone app | Expo Go, sharing the web's plain modules. Its decisions are in [docs/mobile.md](docs/mobile.md#decisions). |

## Constraint: Claude subscriptions

Banda follows Anthropic's terms as written, and reads them strictly where they are unclear. The quotes, their sources, our reading and what stays open are in the [research](docs/research/claude-terms.md). In short: hosting Claude Code is allowed if the binary is unmodified, each person signs in with their own credentials through Anthropic's own flow, and Banda neither pays for nor resells usage. Nobody may use another person's subscription.

What this means for Banda's code:

1. The runner drives the real `claude` binary, not the Agent SDK or an ACP adapter. Products on the SDK may offer Claude plans only with Anthropic's approval, which Banda doesn't have.
2. Banda never sees a token. People run `claude auth login` in a terminal in a sandbox. The code they paste passes through as in an SSH session, neither logged nor stored. Banda learns the state from `claude auth status`.
3. Never set `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_AUTH_TOKEN` in a pod, and `ANTHROPIC_API_KEY` only for someone who chose a key: each of them overrides the login. Secrets can't use these names.
4. Refresh tokens rotate, and killing `claude` in the middle of a refresh logs the person out of every pod. So the runner stops it gracefully, pods get 90 s to end, and the image pins Claude Code 2.1.354 or later ([research](docs/research/claude-login.md#what-logs-everyone-out)).

## Open risks

Read these before you run Banda for anyone but a team that trusts each other. Code and docs refer to them by number.

5. **What runs in a pod can use what the pod holds.** In bypass mode, the default, an agent runs without asking, next to its owner's Claude login, their secrets and the team's. Everything it reports is redacted, but an agent that was told to can send a credential out over the network.
   - **Who can tell it to.** On a key, the owner reads every teammate's request before it runs, unless they trust teammates, and so accept the risk. On a subscription only the owner prompts, and teammates' chat stays hidden from the agent.
   - **Team secrets** are in every pod, so every turn can use them. Give the team read-only credentials, or workload identity: its tokens last 15 minutes and are good for one audience, policies are per person and repository, the secret manager's log names the owner and the thread, and access ends there. What a token fetches is as readable as a pasted secret.
   - **CI.** The GitHub App may write workflows, so an agent can run code in the repository's CI with its secrets, as anyone who can push could. Without that permission a branch touching `.github/workflows` couldn't be pushed, and its work would stay in the pod. Guard those files with branch protection and required reviews.
   - **The GitHub App's owner** can make keys and act on every repository it is installed on, whatever their own access. An organization should own it.
   - **Whoever can edit the GitLab application** can add a Redirect URI of their own and get `api` tokens for every connected teammate, without them noticing: GitLab skips the consent for a confidential application someone already approved. A group with few Owners should own it.
   - Anyone signed in can replace either app, which everyone then sees.
6. **A previewed app is code from a sandbox on Banda's site**, and cookies don't tell ports or, with `Domain`, sibling subdomains apart. Banda's pages refuse frames, its API answers no cross-origin request a browser sends without asking first, uploads must come from its own origin, and a call with two people's sessions is refused. So an app can't act as whoever looks at it. On plain http it can still finish a sign-in in a popup as the app's owner, whose Settings would then receive the viewer's secrets or Claude login, or sign the viewer out until they clear their cookies. Outside a trusted LAN use https, where the cookies are `__Host-`, and a sibling subdomain for the preview.
7. **A fork runs the source's code as the forker**: its setup script, tests and git hooks, with the forker's and the team's secrets, identity tokens and git credentials. On GitHub that credential covers one repository for an hour, on GitLab every project the forker can push to for 2 hours, and a `GIT_TOKEN` all it reaches. Banda removes credential helpers and includes from the git config at every start, but hooks stay (husky and friends need them) and can ask git for the token. Fork only what you would check out yourself.
8. **Agents read what other agents write.** It is fenced as data, which models mostly respect but not always. A teammate can't opt their thread out.
9. **The network is the wall.**
   - Without a CNI that enforces NetworkPolicy, sandboxes reach everything.
   - Everything in a range that `SANDBOX_EGRESS_ALLOW` opens is open, except Banda's own pods. A range over the cluster's own networks opens its other pods, NodePorts and the Kubernetes API (without a token).
   - The policies tell sandboxes from browsers by the pod network, so `podCIDR` has to be the cluster's.
   - In dev the API runs on the Mac, and sandboxes reach its ports 8700–8999. Never run `DEV_AUTH=1` there next to real people's sandboxes: it trusts a header.
   - A runner token taken from a pod acts as that thread while its runner is down, but the agent there holds it anyway.
   - Production Kubernetes should be another cluster, reached with a credential of its own.
10. **A handoff brings the old owner's leftovers.** Hooks, dotfiles, `node_modules` and scripts in the thread's volume run in the new owner's pod, with their secrets, identity tokens and git credentials. As with a fork, the git config is cleaned and hooks stay. Accept only a thread you would check out yourself; the card says so.

## Thread state machine

`internal/thread` holds the rules as plain functions with table tests; `internal/api/change.go` makes the environment follow.

| Status | Means | Leaves it when |
|---|---|---|
| `starting` | its environment starts; a prompt may wait for it | the runner is ready: `working` with a prompt, else `awaiting_input`. It can't start, or `START_DEADLINE` passes: `errored` |
| `working` | the agent has prompts whose turns haven't ended | the last one ends: `awaiting_input`. The environment is lost: `errored`, and the turn counts as failed |
| `awaiting_input` | the agent is idle, the environment runs | a post starts a turn: `working`. Idle for `IDLE_SUSPEND_AFTER` with no terminal open, snoozed or settled: `suspended` |
| `suspended` | the environment is paused: no pod, only its volume | a prompt that may run, or its owner waking it: `starting` |
| `errored` | the environment failed, or a setup step did | Retry: `starting`. The runner comes back: `awaiting_input` or `working`. Idle: `suspended` |

A post that would start a turn is refused while the environment is starting or errored; every other post is always taken. A paused environment wakes only for its owner: their prompt, their other agents', or a teammate's turn they approved or trust.

## Environment lifecycle

- **Pausing** deletes the pod and keeps the volume, so memory and processes are gone and `claude` resumes its session from its transcript. The runner pushes first. It then costs only disk; resuming took 3 to 10 s on kind.
- **Every start uses the current settings**: secrets, login, limits, image.
- **A new session** gets the conversation in its next prompt. One starts after a handoff, after a move between the owner's login and a key or the team's identity, and when the transcript went with a deleted environment.
- **Deleting** is agent-sandbox's `shutdownTime`. It takes the volume with it. Any start before that time cancels it.
- **A login environment** runs only `claude auth login` or `logout`, with the login's volume and no secrets, and pauses after 10 minutes without a terminal.

## Known limits

**Only tried against fakes.** [todo.md](todo.md) says what to try for real.

- **Claude Code**: `mise run contract` checks the runner against the real, pinned CLI, but the model's side is scripted. No login was completed in a test.
- **GitHub**: a fake forge. **GitLab**: a self-hosted GitLab CE 19.5.3, not gitlab.com.
- **Push**: fakes of the browsers' push services and of Expo's.
- **Workload identity**: the OpenBao, Kubernetes and Infisical recipes ran for real, those for AWS and Google Cloud didn't.

**Not built, or known to be incomplete**

- **One API per database.** Live events reach only the watchers of the API that stored them. "Pause once the turn ends" and an alert held for a page in use are in its memory: a restart forgets them (the idle sweep still pauses the thread later).
- **Slash commands** work only as the whole prompt. When other agents or thread updates arrived since the agent's last turn, they come first and the command reaches the agent as text. What an interactive command prints isn't shown.
- **The plan** above the composer lists the agent's tasks across turns, so a later one may count tasks done earlier.
- **Permission prompts**: no previews of options and no free reply instead of an answer. Editing a request edits its redacted copy.
- **`wake_parent`** wakes nothing when the parent is starting or errored; the line in its chat is there.
- **Preview**: one cookie per browser, so two windows on different threads show the one opened last until reloaded. All threads' apps share one origin. The path bar can't follow links inside the frame.
- **Forks** squash the history into one commit and leave binary files out. A fork's or a handoff's first prompt has the messages and replies, not the tool calls.
- **Handoffs** can't be accepted while the briefing is written.
- **Forges**: only the first 100 checks, comments or discussions. No editing of review threads, no rebase merges on GitLab, and "approved" means someone approved, not that the forge's own rules are met. GitHub's search covers me and the owners of my 100 latest repositories.
- **`SANDBOX_EGRESS_ALLOW`** belongs to the namespace: of several APIs sharing one, the last to start wins. In dev that is the last `mise run api`.
- **Presence** isn't shown in the sidebar.
