# Driving `claude` over stream-json

How the pinned Claude Code behaves in `claude -p --input-format stream-json --output-format stream-json`, where its documentation says nothing or too little. The flags and frames the runner uses are in `cmd/runner` (`claude.go`, `agent.go`, `permissions.go`).

Where a claim comes from:

- **[contract]**: `mise run contract` checks it against the CLI pinned in the sandbox image, on every pull request that touches it.
- **[seen]**: seen once in the pinned 2.1.301 against the same fake Messages API, 2026-12-29. No test guards it: look again when you raise `CLAUDE_VERSION`.
- **[doc]**: Anthropic's documentation. **[sdk]**: the types of `@anthropic-ai/claude-agent-sdk`, October 2026. **[binary]**: strings in the CLI, October 2026. We haven't seen these three happen.

To see for yourself, write a test beside `contract_test.go` and run `mise run contract -- -test.run <name>`. Never run the real `claude` on the Mac.

## Process

- `--verbose` is required with stream-json output, or the CLI exits 1 [seen].
- **A line on stdin that isn't JSON ends the process** with exit 1; a line of an unknown `type` is ignored [seen]. So `write` only sends marshalled values.
- Closing stdin ends it: with exit 0, or 1 if the last turn failed. In the middle of a turn it finishes the turn and sends its `result` first; a permission question that is open then counts as denied [seen]. SIGINT (exit 0) and SIGTERM (exit 143) end the turn without a `result`, so neither is a way to interrupt [seen]. The `interrupt` request is: the turn ends with an error result and `terminal_reason` `aborted_tools` or `aborted_streaming`, and the process takes the next prompt [contract].
- `--session-id` of a session that exists is refused, exit 1 [seen]: hence `hasTranscript`.
- `--resume` finds a session from any folder and goes on in its first transcript, under `projects/<the first folder>` [seen]. It restores the conversation but not the permission mode, `--mcp-config` or the system prompt's additions [doc]. A profile changed later reaches the model only with `--system-prompt-snapshot off` [contract].
- `CLAUDE_CODE_EFFORT_LEVEL` beats `--effort` [seen], and `CLAUDE_CODE_OAUTH_TOKEN` beats the login [doc]. Banda reserves the prefixes `CLAUDE_` and `ANTHROPIC_` in secrets.
- In `-p` the repository's own hooks and MCP servers run without a trust question [doc]. `--bare` would stop that, but it doesn't read a subscription login either.
- Transcripts are deleted after 30 days unless `cleanupPeriodDays` says otherwise [doc]; the sandbox image sets it.

## Turns

- **Prompts fold.** One written while a tool runs joins the turn at the next tool result, and one `result` ends both. One written while the model answers without a tool gets a turn of its own. Only `user_message_uuids` on the `result` tells which prompts it ended; `queued_turn_count` stays 0 [contract].
- **Look at `is_error`, not `subtype`**: a failed request ends as `"subtype":"success","is_error":true,"terminal_reason":"api_error"` [contract].
- `system/init` comes at every turn, not once [seen].
- An `assistant` line holds one finished content block (seen in October 2026, not checked again), with `stop_reason` still null [seen].
- **`total_cost_usd` is the session's total so far, not the turn's cost.** `--resume` goes on from the total of the session's last clean exit (SIGTERM is one): a killed process forgets what it spent. The runner's `costs` works out each turn's [contract]. On a subscription it is an estimate, not a bill [doc].
- **Background work would start turns nobody asked for.** By default a subagent runs in the background: its tool result comes at once, its work ends after the turn's `result`, and then the CLI starts a turn by itself (seen in October 2026). `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` takes `run_in_background` from Agent and Bash [contract].
- `/compact`, the repository's commands and its skills run when the prompt starts with the slash. Any text before it makes it an ordinary prompt. A compaction sends `system/compact_boundary` and a `result` with `num_turns` 0 [contract].
- **`/clear` starts another session**, with an id of the CLI's own choice, at zero cost and without the old plan; the old one stays on disk, and `--resume` with its id brings it all back. So the runner reports the new id with the turn's end, and Banda resumes that one. `/compact` stays in its session [contract].

## Tools

- The subagent tool is called `Agent` in the model's calls, while `system/init` still lists `Task` [contract]. Its lines carry `parent_tool_use_id`; its result repeats its answer, so the runner drops its text.
- **Plans**: `-p` has no `TodoWrite`. `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` offers `TaskCreate` and `TaskUpdate`, which change one task per call. The whole list is only in `$CLAUDE_CONFIG_DIR/tasks/<session>/<id>.json`, so the runner reads it there. It survives turns and restarts; a deleted task's file goes [contract].
- **Dev servers**: without background tasks nothing tells the model how to run a long process. One started with `&` returns at once and keeps serving after the turn and after `claude` exits. One in the foreground holds the turn until Bash's timeout (2 minutes unless it sets one) and is killed then [contract]. Output it doesn't redirect goes to a file the CLI deletes, so the agent can't read it later.

## Permissions

The runner starts `claude` with `--permission-mode default --permission-prompt-tool stdio --allow-dangerously-skip-permissions` and then sends `set_permission_mode`: bypass can be entered later only if it was allowed at the start [doc].

- A question arrives as a `control_request` of subtype `can_use_tool`, and the turn waits for the answer without a time limit [doc]. The answer is `{"behavior":"allow","updatedInput":…}` or `{"behavior":"deny","message":…}`, and the model reads the message as the tool's result [contract].
- **`updatedInput` runs as given.** The model isn't told that it was changed [doc].
- **Even in bypass some calls ask**: `AskUserQuestion` [contract], `rm` on critical paths, ask rules of the repository's settings, and MCP tools that demand it [doc].
- **`AskUserQuestion`** is answered by allowing it with `answers` added to the input: from the question's text to the chosen label, several joined with ", ", or the person's own words [contract].
- **`ExitPlanMode`** has an empty input from the model. The CLI adds `plan` and `planFilePath`, read from the file it told the model to write. Allowing it doesn't leave plan mode for the mode Banda wants, so the runner sets that next [contract].
- **`EnterPlanMode`** switches without asking the host [contract], so the runner takes its successful result as the switch.
- The CLI may withdraw a question with `control_cancel_request` [sdk]. Handled, never seen.
- **"Always allow" is Banda's own.** The CLI's `permission_suggestions` would write the rule into the session, which a restart forgets, or into `.claude/settings.local.json` in the checkout, which lands in the diff.
- A question lives in the process: a restart loses it and its turn.

## Failures

- **Retries**: `system/api_retry` names the cause: 529 `overloaded`, 429 `rate_limit`, 500 `server_error`, a dropped connection `unknown` with status 0. Ten attempts, and nothing marks the one that worked [contract].
- **No login**: a synthetic assistant message and an error `result` "Not logged in · Please run /login", at once and without a request [seen].
- **A refused login or key (401)** is retried like the others, with `error` `authentication_failed` [seen]. The runner interrupts at the first one. It does the same for `oauth_org_not_allowed`, `account_on_hold` and `billing_error` [doc].
- **Usage limit**: a 429 with `anthropic-ratelimit-unified-*` headers. On an API key the CLI reads none of them: ten retries, then "API Error: Request rejected (429)", and the reset time appears nowhere [contract]. On a subscription it sends `rate_limit_event` with `rate_limit_info`: `status`, `resetsAt`, `rateLimitType` such as `five_hour` [sdk]. Nobody has seen one at a real limit yet, so the runner only logs it (todo.md).

## Raising `CLAUDE_VERSION`

`mise run contract` runs in CI. Then check the claims marked [seen], make `deploy/fake-claude` follow what changed, and read the changelog for "sign-in", "stream-json" and `-p`. The login fixes since 2.1.301 are in [claude-login.md](claude-login.md#what-logs-everyone-out). Known to come: `keep_alive` lines on stream-json (2.1.333), which the runner ignores like any unknown type. The contract tests were tried on 2.1.358 (2026-12-29): all pass but `TestContractTurn`, as that version keeps the task tools and Banda's MCP tools out of the request until the model looks for them with `ToolSearch`. `ENABLE_TOOL_SEARCH=false` offers them as before, and then it passes too.
