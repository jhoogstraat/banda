# agent-sandbox: what Banda works around

What the [agent-sandbox](https://github.com/kubernetes-sigs/agent-sandbox) controller does and doesn't do for an environment, and the alternatives we turned down. Checked 2026-12-29 against the source of the pinned v1.0.8. What Banda does in each thread state is in [PLAN.md](../../PLAN.md) ("Environment lifecycle").

## Behaviour Banda relies on

- **Suspended** deletes the pod and keeps the Sandbox and its volumes: memory, processes and `emptyDir` are lost. **Running** creates a pod from the *current* `podTemplate`. A template changed while a pod runs reaches only the next pod, so `internal/sandbox` patches the template and deletes the old pod in one start.
- A volume from `volumeClaimTemplates` belongs to the Sandbox: it survives a suspend and is deleted with the Sandbox. The templates are immutable, so an environment keeps the volume size it was created with.
- `shutdownTime` with `shutdownPolicy: Delete` deletes the Sandbox and with it the volume. Removing both before that time cancels it. This is the only timer the controller has.
- The pod is named like the Sandbox.

## Limits

- **No idle suspend and no wake on traffic** ([#849](https://github.com/kubernetes-sigs/agent-sandbox/issues/849), [#968](https://github.com/kubernetes-sigs/agent-sandbox/issues/968), both open; "planned" on the roadmap). Banda's API has the idle ticker; delete it when upstream has one that knows a turn is running.
- **A failed pod stays failed** (an eviction, say): Banda's Retry deletes it. v1.0.8 can recreate it itself with `failedPodPolicy: Recreate`, which Banda doesn't set.
- **No memory snapshots** ([#694](https://github.com/kubernetes-sigs/agent-sandbox/issues/694), open): a resume is always a pod start plus `claude --resume`.

## Rejected

- **Warm pools and claims**: a claim with its own `env` or volume is always a cold start, and every thread has both.
- **[Agent Substrate](https://github.com/agent-substrate/substrate)** keeps processes alive through a pause by checkpointing them. Read again on 2026-12-29 at v1.1.0; never installed. It has no volume that several actors share, so no login shared by a user's threads. It freezes `claude` wherever it is, also in the middle of a token refresh, which can log the user out (inferred; hooks to prepare for it are open in [#450](https://github.com/agent-substrate/substrate/issues/450)). It runs no plain containers, only gVisor or micro-VMs, and brings a control plane with a Postgres and an object store of its own. The reasons that it was before 1.0 and blocked WebSockets no longer hold. Look again when paused environments must keep their dev servers running, or a resume must take under a second.
- **GKE Pod Snapshots**: memory snapshots, but only on GKE and without the persistent volumes (documentation of October 2026).
- **kagent**: runs the real `claude` too, but only on API keys its gateway holds, so nobody could use their own subscription (October 2026, not read again).
- **gVisor or Kata now**: agent-sandbox only passes `runtimeClassName` on, and its gVisor guide for kind needs a Linux host, which the dev setup isn't. Worth adding on a Linux cluster.
