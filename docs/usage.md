# Using Banda

How threads behave, what each part of the app is for, and how to prepare a repository. Setting Banda up is in [configuration.md](configuration.md) and [deployment.md](deployment.md).

## Threads

A thread is one piece of work: one owner, one Claude Code agent and one sandbox with the repository on a branch of its own. The first message creates it. Pick the repository, branch, model, effort, profile and permission mode in the composer; [Settings](#settings) has what they start at. Before your first thread, connect Claude Code once (Settings, or **Log in to Claude Code** in the thread). The login is shared by all your threads.

Everyone reads every thread. The sidebar shows yours, by what they need:

| Section | Holds |
|---|---|
| **Mentioned** | teammates' threads you are mentioned in and haven't answered, or that are offered to you |
| **Needs input** | what blocks on you: a permission or a plan, a teammate's request, an error, a login |
| **Ready** | finished in the last 3 days, or still unread |
| **Working** | the agent works, or the environment starts |
| **Earlier**, **Snoozed**, **Settled** | the rest, folded |

- **Snooze** puts a thread away until a time, **Settle** until you want it back. Both are yours alone; on your own thread they also pause its environment. A running turn ends first, but a permission it waits for is denied.
- **Decisions** lists every request you can answer, across all threads. **Team** has the [board](#the-team).
- `Cmd/Ctrl-K` finds threads and messages and runs the thread's actions; `?` lists the keyboard shortcuts. The **Search** page filters by person, kind, project and date.
- Opening a thread again takes you to **New since you last looked**, if that is among the latest 500 events. What you typed but didn't send stays in that browser.
- The owner renames a thread in its **…** menu; a line in the chat says so.

**Attachments**: paste, drop or pick up to 5 files a message: images (PNG, JPEG, GIF, WebP, up to 5 MB) and text files (UTF-8, up to 256 KB).

**Slash commands**: type `/` for Claude Code's own, the repository's and your own commands and skills. One works only as the whole message. After `/clear` the agent, and a fork of the thread, know nothing from before it; the page still shows it.

**While the agent works**, your next message joins the running turn or waits for its end. The line above the composer says what it is doing, or that Anthropic is overloaded and it tries again; its task list is pinned there. The round button stops it.

**The right pane** has the diff, the files, the pull request, a terminal (the owner's) and a browser on whatever listens on a port in the sandbox, such as a dev server. When one starts, a line in the chat offers **Open preview**.

## Teammates

Anyone posts into any thread, mentions people with `@name`, reviews the diff and forks the thread.

**Chat mode.** In agent mode, every message of the owner goes to the agent. Once someone else posts or a person is mentioned, the thread is in chat mode: people talk, and only a message with `@agent` goes to the agent. Messages between people are marked **Hidden from agent** and the agent never sees them. The owner switches back with the chip above the composer.

**On a Claude subscription only the owner runs the agent** (Anthropic's terms). A teammate's `@agent` post is a suggested prompt. The owner can **Use as draft** to edit its text, files and review comments in their message box, or **Send** to send it as their own right away. The agent never sees a suggestion that wasn't sent. A teammate's own work belongs in a fork, on their own login.

**On an API key** a teammate's `@agent` post is a request, which the owner approves or declines, or which runs at once where the owner trusts teammates (the **…** menu).

- Switching to a subscription withdraws waiting requests and ends the trust.
- Switching to a key restarts the environment once its turn ends; until then approving and trusting wait.
- What a post was stays: a suggestion doesn't become a turn later.

**On the team's Console account**, where your team [set one up](configuration.md#team-console-identity): the **…** menu has **Run on the team's Console account**. That one thread then works as on an API key, paid by the team. Its agent's sub-threads stay on that account, and its agent can't start a turn in your threads on a subscription: such a post waits there as a suggestion. A handoff turns it off.

Moving a thread between your subscription and a key or the team's account starts a new Claude Code session. The agent gets the conversation in its next prompt, but not the personal commands and skills in your subscription's Claude folder.

### Reviewing

Click or drag line numbers in the diff to comment. The comments are sent as one message, with **Ask @agent** ticked for the owner. Without it, it is a note that starts no turn.

### Handing a thread over

**Hand off to a teammate** in the **…** menu, with a note if you like. If the agent is idle it writes them a briefing first. They have to accept, and then own the thread: its turns run on their login, with their secrets, in a new session that gets the conversation and the briefing. Branch, files and chat stay; trust and "always allow" don't. It can't be accepted while the agent works. An agent can offer its own thread too, when you ask it to.

Git hooks and every other file in the checkout stay, and run with the new owner's credentials. Accept only a thread you would check out yourself ([why](../PLAN.md#open-risks)).

### The team

The **Team** page shows everyone's threads of the last week, a column per person: what needs them, what works, what was done in the last day. People with nothing current are folded under **Quiet this week**. On top, the brief says what happened since your last visit. A person's name opens their page, with all their threads.

When two threads change the same files of one repository and base branch, both say so (**Overlaps with …**), and so do the diff and the board.

## Forks, races and sub-threads

- **Fork** any thread to try another way: up to 4 tries, with another model, effort or instruction. A fork is yours. It starts from the source's changes after its last finished turn, committed or not, and its conversation. If the changes no longer apply (the base branch moved on, binary files, a diff over 1 MiB) it starts from the base branch and says so.
- **Try N ways** in the new-thread composer runs one prompt in 2 to 4 threads, or once per model. The compare page shows them side by side: status, last reply, cost, time, and which files differ. **Pick this one** settles your other tries. **Ask an agent to judge** has a sub-thread of yours rank them.
- **Spawn a sub-thread** splits work off. It starts from the parent's branch if that was pushed, and with its parent's settings unless you pick others. The parent's chat gets a line when it finishes or fails.
- **Agents** can do this too: list, read, search and post into threads, and start sub-threads (by default 3 deep and 8 at a time per person). An agent runs only agents of its own owner. Its post in anyone else's thread is chat.

## Permissions

The permission chip sets what the agent asks you for in that thread:

| Mode | It asks before |
|---|---|
| **Bypass permissions** (default) | nothing |
| **Ask before edits and commands** | edits and commands |
| **Accept edits** | commands other than edits |
| **Plan** | everything: it only reads until you approve its plan |

Requests appear in the chat and in Decisions. You answer them, or on an API key your teammates once you trust them; a plan only you. You can change a command or an edit before you allow it. "Always allow" covers that tool, or something narrower such as `npm test …` or edits in one folder, for the rest of the thread; the **Allowed** chip takes it back.

When the agent asks a question, everyone can vote. Your answer is what it gets, or a trusted teammate's; on a subscription a vote only advises you.

A request doesn't survive a restart of the environment: the card says it is gone, and so is its turn.

## Profiles

The profile chip sets who the agent works with. It changes how the agent talks and works with you, never what it may do.

- **Engineer** (default): Claude Code as it is.
- **Specification**: talks through what you want in plain language and writes a spec with you. Once you confirm it, an Engineer sub-thread builds it, and the agent tells you what came of it.
- **DevOps**: explores and explains production with your environment's credentials. Read-only first; it asks before any change.
- **Business**: does business work for you, such as documents, data and automation, and shows results, not code.

The owner can switch it, like model and effort, any time. It applies once the agent's turns have ended. The first message that runs on another model or effort has a note under it, such as `high → xhigh`.

## Environments

An environment pauses after 30 minutes without activity and wakes with the next prompt, in seconds. Files stay; running processes don't. Your work is safe:

- After every turn that changed something, and before every pause, the branch is pushed. Uncommitted changes are never committed for you: they stay in the environment, and a line in the chat says so.
- An environment is only deleted if all its work was on origin: 7 days after you settle the thread, or after 30 days without activity. **Recreate environment**, or your next prompt, continues from the pushed branch.

**When one doesn't start**, the chat says what Kubernetes waits for, such as "Waiting for room on a node: …", and starts once that is over. After 10 minutes it stops with the last reason. A start that can't fix itself (the image can't be pulled, the container can't be configured, the runner keeps exiting) stops at once; that usually needs an admin first. **Retry** starts over. A handed-over thread whose volume is on another node never starts: hand it back, or fork it.

(An admin can change these times: [configuration](configuration.md#environments).)

## Work without a repository

Pick **No repository** in the composer. The agent starts in an empty folder; the Files tab and the terminal work on it, but there is no diff, push or pull request. The folder lives only in that environment, which is therefore never deleted. A fork gets the conversation but not the files, and sub-threads have no repository either.

You can add a repository later, between turns: **Add a repository** in the **…** menu, or click **No repository** in the header. The files already there become uncommitted changes on the thread's own branch; where the base has the same file, yours stays. If the checkout fails, the folder is left as it was, and **Change the repository** corrects the URL or the branch, or removes it. Once a checkout succeeded it can't be changed.

## Preparing a repo

Before the agent starts, a thread installs the tools in the repo's `mise.toml`, `.mise.toml` or `.tool-versions` with [mise](https://mise.jdx.dev), then runs `.banda/setup.sh` with bash in the checkout: once per thread, again when the script changes, for at most 15 minutes. If a step fails, the thread stops with its output; the terminal still works, and **Retry** runs the setup again.

`.banda/profiles/<name>.md` (`engineer`, `spec`, `devops` or `business`) replaces that profile's text for this repo, from the agent's next start.

The sandbox has Node 26 with npm, but no `corepack`. A repo that needs another Node, or pnpm or yarn, names it in its mise config.

## GitHub and GitLab

Once a thread's branch is pushed, its owner opens a pull request (GitLab: merge request) from the header, or links the one that is open. A pull request the agent opened itself is linked when its turn ends: with `gh`, or on GitLab with `git push -o merge_request.create` (the thread's git token can't call GitLab's API, so `glab` needs a `GITLAB_TOKEN` secret).

![The Pull request tab](screenshots/pull-request.png)

- Everyone sees it: a chip with its state, the **Pull request** tab with checks, reviews and the conversation, and a line in the chat when something changes, which the agent reads with its next prompt.
- The owner edits it, marks it draft or ready, asks for reviews, adds labels and merges it. Anyone with an account connected comments, replies and resolves threads, as themselves.
- Agents read any thread's pull request, and comment on their own thread's as their owner.
- Banda asks the forge every 30 seconds while someone has the thread open, less often otherwise. It needs no webhooks.

Without a known forge or a token, the header links to the forge's own page for a new pull request. Self-hosted forges have to be named in [`FORGE_HOSTS`](configuration.md#self-hosted-forges).

**Connect once.** On GitHub the team sets up a GitHub App, on GitLab an application per host; anyone signed in can do it. Then everyone connects their own account under Settings → **Accounts**. When something is missing, the thread says what, with a button that does it.

### The GitHub App

Settings → **GitHub App**:

1. **Create it.** Pick the host and who owns it: an organization (the default) or your own account. The owner reaches every repository it is installed on, whatever their own access, so for an organization's repositories use the organization. Banda checks what GitHub made and keeps nothing if it differs from what it asked for.
2. **Install it** on the accounts whose repositories threads use.
3. **Connect your account**: Settings → **Accounts** → **Connect GitHub**.

From then on pull requests, comments and merges go out as you. Git in your threads gets a token that lasts an hour and reaches only the thread's repository, read-only if you may only read it. **Disconnect** revokes Banda's access on GitHub.

- **Replacing or removing the app** ends everyone's connection: each connects again, and an owner of each account installs the new one. The old app stays on GitHub, where its owner can delete it. Settings shows who did it.
- **Moving it from your account to an organization**: on GitHub, the app's settings → **Advanced** → **Transfer ownership**. Its id, keys and installations stay, so Banda keeps working.

### GitLab

Settings → **GitLab**, once per GitLab host:

1. **Create an application on GitLab.** Pick the host and who owns it: a group with few Owners (only they can open that page; anyone else gets a 404), or on a self-hosted GitLab the instance (an administrator makes it, and can mark it trusted to skip the consent screens). Not a person's account: whoever can edit the application can get every connected teammate's tokens ([risk 5](../PLAN.md#open-risks)). Settings shows what to fill in: a name, the Redirect URI, Confidential ticked, and only the scopes `api` and `write_repository`.
2. **Paste its Application ID and Secret.** GitLab shows the secret only once; **Renew secret** there makes a new one.
3. **Connect your account**: Settings → **Accounts** → **Connect GitLab**. GitLab asks twice: once for Banda (`api`), once for git in your threads (`write_repository`). Approve both, with the same GitLab account. If GitLab says "The requested scope is invalid, unknown, or malformed", the application lacks one of the two scopes: add it there and connect again.

From then on merge requests, comments and merges go out as you. Git in your threads gets a token that only does git and lasts at most two hours. GitLab can't limit it to one project: it reaches **every project you can push to** on that host. The `api` token never enters a sandbox.

- **Disconnect** revokes both tokens. So does revoking Banda on GitLab (User settings → Applications); Banda then notices at its next call.
- **Replacing or removing the application** ends everyone's connection through it. A renewed secret of the same application keeps them.
- If Settings says the application needs attention, someone renewed its secret or deleted it on GitLab. Connections keep until it is fixed.

An app that an admin made by hand ([deployment](deployment.md#github-app)) is changed where it was made, not in Settings.

### Tokens instead of an app

Without an app, or until you connect, Banda uses the token in your secrets, the same one your threads get. Where the team has an app this is deprecated.

| Forge | Secret | Token |
|---|---|---|
| GitHub, GitHub Enterprise Server | `GIT_TOKEN` | Fine-grained: Contents, Pull requests read and write; Commit statuses, Checks, Metadata read (Actions read for workflow runs). Classic: `repo`. |
| GitLab, self-hosted GitLab | `GITLAB_TOKEN`, else `GIT_TOKEN` (git in threads uses only `GIT_TOKEN`) | A personal access token with the scope `api` (`write_repository` alone pushes but can't open merge requests). |

### Git in a thread

Banda manages git's credentials. At every start it removes credential helpers and includes (`credential.*`, `include.*`, `includeIf.*`) from the checkout's and the thread's git config, before it sets its own. Hooks stay. It replaces every git token it gave a thread with `[redacted]` in what the thread reports.

## Settings

**You**, yours alone:

- **Claude Code**: your subscription's login, or an API key.
- **Accounts**: your GitHub and GitLab connections.
- **Git identity**: who your threads' commits are by; by default your sign-in's name and email.
- **New threads**: the model, effort, permission mode and profile new threads start with.
- **Secrets**: environment variables in all your threads, redacted from what they report. A personal one beats a team one of the same name.
- **Phones**: where you are signed in with the [phone app](mobile.md). A sign-in lasts 30 days; **Sign out** ends it at once.

**Team**, where a change applies to everyone and anyone can make it:

- **GitHub App** and **GitLab**: [above](#github-and-gitlab).
- **Team secrets**: in every thread of every teammate, so shared credentials need no setup. Every agent can use them: prefer read-only ones.
- **Workload identity**: lets a secret manager or cloud trust Banda, so agents fetch what they need instead of getting pasted credentials. Settings has the steps for OpenBao/Vault, Infisical, AWS, Google Cloud and Kubernetes, filled in for your Banda ([how it works](configuration.md#workload-identity)).

**This browser**, kept where you set it:

- **Notifications**: when the agent asks or fails, finishes, someone mentions you, a login is needed. Once allowed they also come while Banda is closed. Never for the page you are on: that one waits a minute, and comes if you did nothing meanwhile. "My agent finishes" starts turned off, except in a browser they reach only while Banda is open (Brave by default). **Send a test notification** checks the whole way. On an iPhone or iPad, add Banda to the Home Screen first (Share → Add to Home Screen), open it from there and sign in: iOS delivers only to installed web apps, over https.
- **Appearance**: the theme (Highlighter, Logbook, Common room) and light or dark.
- **Keyboard shortcuts**: the list of them.

Changes to secrets, logins and the git identity apply when an environment next starts.
