# Claude's terms: what Banda may do

What Anthropic's texts allow and forbid for hosting Claude Code, and the reading Banda works by. Researched 2026-10-24 to 2026-10-31; every quote was found word for word on its page again on 2026-12-29. **Text** is quoted. **Reading** is ours: only Anthropic can settle these points, and we decided not to ask.

Read the pages again when one changes, before a feature that touches who starts a turn or who holds a login, and before a release.

## The texts

**Legal**: [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) of Claude Code. **Consumer**: the [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) (Oct 8, 2025; Free, Pro, Max, Ultra). **Commercial**: the [Commercial Terms](https://www.anthropic.com/legal/commercial-terms) (Jun 17, 2025; Team, Enterprise, API). **Usage Policy**: the [Usage Policy](https://www.anthropic.com/legal/aup) (Dec 8, 2026).

| About | Text | Source |
|---|---|---|
| Hosting | "preinstalling or running Claude Code in your products or services (e.g. in hosted sandboxes or other agent infrastructure) requires agreeing to our Commercial Terms of Service and complying with the conditions below" | Legal |
| | "The Claude Code binary must not be modified.", and "customers may not remove, disable, or restrict any authentication method built into it" | Legal |
| | "Customers may not pay for, resell, or intermediate Claude usage on their end users' behalf. Each end user must authenticate with their own Anthropic API key, Claude subscription plan credentials, or 3P inference provider credential" | Legal |
| Login | Allowed: "an end user … signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code" | Legal |
| | "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users." | Legal |
| | "developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow" | Legal |
| | "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK." | [Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) |
| Someone else's account | "You may not share your Account login information, Anthropic API key, or Account credentials with anyone else or make your Account available to anyone else." | Consumer, §2 |
| | "Each seat on a Team plan is assigned to one named individual, and only that person may use it." "Users can't route their work through another user's account to use that user's remaining usage." | [Team seats](https://support.claude.com/en/articles/12004354-purchase-and-manage-seats-on-team-plans) |
| | "To give someone else access, assign them their own seat." | [Enterprise seats](https://support.claude.com/en/articles/13393991-purchase-and-manage-seats-on-enterprise-plans) |
| | Forbidden: to "provide access to Claude through unauthorized means, including services that route requests through consumer subscriptions" (in force since 2026-11-12) | Usage Policy |
| Inputs | "You are responsible for all Inputs you submit to our Services and all Actions." | Consumer, §4 |
| Automation | Forbidden "through automated or non-human means, whether through a bot, script, or otherwise", except with an API key "or where we otherwise explicitly permit it" | Consumer, §3 |
| | "when you're signed in with your Claude plan, the Claude Agent SDK and claude -p still draw from your subscription limits" | [SDK and plans](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) |
| Work use in the EEA | "You agree that you will not use our Services for any commercial or business purposes". Only in the version served in the EEA ([/DE](https://www.anthropic.com/legal/consumer-terms/DE)), not in the [US](https://www.anthropic.com/legal/consumer-terms/US) one | Consumer, §11 |
| API keys | Allowed: "configuring an API key in a development environment, secrets manager, or machine image for use by the customer's own authorized users — provided the resulting usage is billed to the key owner … and is not resold or intermediated" | Legal |
| Names | "You can accurately say, in plain text, that your product has Claude Code preinstalled or that it runs Claude Code. But you can't use the Claude Code or Anthropic names or logos as part of your own product" | Legal |

The hosting section, the hosted-login exemption and the "collect, store, or intermediate" sentence appeared on the legal page between 2026-08-16 and 2026-08-30 (Wayback snapshots). They are young, so expect them to move.

## Q2: teammate turns and shared use

A turn started by someone else on the owner's subscription conflicts with the seat rules as written, and with the Consumer Terms at least in spirit. The owner approving it doesn't help: the texts have no notion of "with the subscriber's approval", and approval doesn't change whose account pays. So on a subscription only the owner starts turns.

**Why proposals require the owner to send.** What decides a case is whose work it is and who submits the prompt:

- A teammate steering the owner's own task (a review comment, a missed requirement) is the owner's own use, like a pasted Slack message.
- A teammate getting their own task done in the owner's thread is "route their work through another user's account", whoever presses Send.

Banda can't tell these apart. So a proposal never reaches the agent by itself: only the owner of the Claude account sends the concrete message to the agent (either edited via **Use as draft** or sent directly via **Send**), and the product points a teammate's own work at Fork. The guard rails:

1. Only the owner sends a proposal's message to the agent — one at a time, never automatically, never queued or batched.
2. A proposal is never context for the agent either, or "the owner decides" would be false.
3. Banda never strips or rewrites a name to make a teammate's request look like the owner's.
4. No guests or invite links: an outsider is "anyone else" under every reading.

An owner who sends a teammate's own tasks as a habit still breaks the seat rule. Banda makes that the longer way round, not impossible.

**What Anthropic's own products do.** Work several people hand to Claude in a shared place is billed to the organization, not to a member's seat ([Claude Tag](https://claude.com/docs/claude-tag/overview), [Code Review](https://code.claude.com/docs/en/code-review-costs)). Two features don't fit: the [GitHub Action](https://code.claude.com/docs/en/github-actions) on a `claude setup-token` answers "whenever someone mentions `@claude`", and [channels](https://code.claude.com/docs/en/channels) pass on messages of contacts the subscriber allowed. They are feature pages, not terms, so we don't take them as permission.

**What the text allows instead:** an API key or the team's Console identity (Workload Identity Federation), "for use by the customer's own authorized users". That is where Banda offers teammates' turns and trust. A person's private key has the same problem as their subscription.

## Decision (2026-10-24)

Banda complies with the text as written and takes the strict reading where it is unclear:

| Point | Strict reading | How Banda meets it |
|---|---|---|
| Hosting | Whoever runs Banda has agreed to the Commercial Terms, also when everyone logs in with a plan of their own | A prerequisite in docs/deployment.md and the README. Banda can't check it |
| Work use of Pro, Max or Ultra in the EEA and Switzerland | Not allowed | The same: people there use a Team or Enterprise seat or an API key |
| Teammate turns | Nobody but the subscriber starts a turn on a subscription, and a turn that may be a teammate's can't reach that login | Teammates' turns and trust only on an API key or the team's Console identity, in a pod without the login's volume. Such a thread's agent starts no turn on a subscription |
| The login code | Banda never collects, stores or reads a Claude credential | The user runs the binary's own `claude auth login` and signs in on claude.ai in their own browser. The code they paste passes through the terminal stream, neither logged nor stored. Banda learns the login state from `claude auth status`, not from the credentials file |
| Offering login | No Claude login form of Banda's own | The buttons open a terminal running the binary's login, named as Claude Code's |
| The login volume | Only the mechanism Anthropic documents for [dev containers](https://code.claude.com/docs/en/devcontainer): "mount a named volume at `~/.claude` and set `CLAUDE_CONFIG_DIR`" | Each user's volume is mounted only by their own pods, never by the API |
| Turns no person started | Only the owner's own agent, for the owner, through `claude -p` | Agents' sub-threads are their owner's; `wake_parent` wakes once, then only after a person posted; depth and running caps |
| Names and logos | Plain text only | "Runs Claude Code" in text; no Claude or Anthropic logo |

## What the text leaves open

- Whether passing the one-time login code on unread is to "intermediate" a credential. It is the closest call. Anthropic documents the same paste for [WSL2, SSH and containers](https://code.claude.com/docs/en/troubleshoot-install#oauth-login-fails-in-wsl2-ssh-or-containers).
- Whether a hosted platform keeping the login's volume is the binary storing its own login, or the platform storing it. The docs show it for one engineer's container.
- Whether a "Log in" button that opens the binary's login is "offering" login.
- Who agrees to the Commercial Terms for a self-hosted open-source tool. Likely the team that runs it.
- Whether Banda counts as a "third-party tool", whose use Anthropic may draw "from usage credits rather than subscription limits" ([support article](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account)).

## Rejected

- **The Agent SDK on people's plans**: needs an approval ("unless previously approved") that Banda doesn't have. That other products do it says nothing about what they agreed.
- **Accepting a `claude setup-token`** in Banda's settings: that is collecting and storing a Claude.ai credential.
- **Anthropic's [self-hosted environments](https://code.claude.com/docs/en/self-hosted-environments)**: a Team and Enterprise beta driven from claude.ai, which would replace Banda's threads.
