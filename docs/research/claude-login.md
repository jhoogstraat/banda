# The Claude login that a user's pods share

Why a login lives on one volume per user, what breaks it, and what a storage class must do. What Banda built is in [PLAN.md](../../PLAN.md) ("Claude login"); whether it may, in [claude-terms.md](claude-terms.md).

Sources: Anthropic's docs and changelog, read again 2026-12-29; **[binary]**: strings in the `claude` of October 2026, undocumented.

## How the login behaves

- It is `$CLAUDE_CONFIG_DIR/.credentials.json` (mode 0600), with the account in `.claude.json`. Only with `CLAUDE_CONFIG_DIR` set do both land in one folder ([authentication](https://code.claude.com/docs/en/authentication), [dev containers](https://code.claude.com/docs/en/devcontainer)).
- **Refresh tokens rotate, and an old one used again revokes the login everywhere** ([troubleshooting](https://code.claude.com/docs/en/troubleshoot-install#not-logged-in-or-token-expired)). So there can be only one copy: a copied, symlinked or `subPath`-mounted file forks the chain or is replaced by a private file at the next refresh ([#76561](https://github.com/anthropics/claude-code/issues/76561)). Share the folder, never the file.
- The access token lasts about 8 hours. The login itself ends too, and the CLI warns a few days before.
- "Parallel sessions on one machine share a saved login and coordinate its renewal so that only one process refreshes the token at a time." Nothing is promised beyond one machine.
- The lock is the folder `.oauth_refresh.lock`, renewed every 5 s and taken over once it looks untouched for 60 s; a holder in another PID namespace is recognised and left alone [binary]. After a wait a process reads the credentials again.

So pods that share the volume do coordinate, if the storage has an atomic `mkdir` and `rename` and shows both on every node at once. `deploy/check-shared-storage.sh` runs this protocol from two nodes, without a real login. NFS passed only as 4.0 with its caches off ([deployment](../deployment.md#shared-claude-volumes)). Not checked: the real CLI refreshing a real login from two nodes.

## What logs everyone out

A process killed between the refresh request and the write loses the new token. The next one sends the old token and clears the file for all pods. Reported with ten headless sessions on one login ([#102985](https://github.com/anthropics/claude-code/issues/102985), open), where it stopped once nothing killed those processes. The cure is one `claude auth login` in any pod.

Hence the runner's rules: close stdin and wait, then SIGTERM, never SIGKILL within the pod's 90 s of grace; no `claude` subcommand under a hard timeout.

**Don't go below 2.1.354.** These versions fixed ways to lose the login ([changelog](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)); we haven't tried the fixes with a real login:

| Version | Fixed |
|---|---|
| 2.1.301 | short commands exited in the middle of a refresh |
| 2.1.317 | `claude auth status` exited before a slow refresh was saved. The runner calls it at every start, and every 5 s while it waits for a login |
| 2.1.337 | `claude auth login` could lose the new login after a slow renewal |
| 2.1.352 | signed out when the program that started Claude Code stops it right after an answer |
| 2.1.354 | every prompt failed with a 401 when a leftover `.oauth_refresh.lock` had a file in it |

## Rejected

- **A login per pod**: no races at all, but a paste of the code for every thread. It stays the way out if the terms ever rule out the volume: give it the pod's lifetime.
- **One pod per user for all threads**: the documented "one machine" case, but threads lose their isolation.
- **`claude setup-token`**: a one-year token without refresh or races, but Banda would have to store it ([terms](claude-terms.md#rejected)).
- **`CLAUDE_CODE_OAUTH_REFRESH_TOKEN`**: the same, and every pod would fork the chain.
- **`apiKeyHelper` with a login's token**: refused with a 401 ([#97350](https://github.com/anthropics/claude-code/issues/97350), not checked by us).
- **A device code**: claude.ai login has none, and `/login` doesn't exist in `-p`. So login needs a terminal.
