---
name: run-locally
description: Boot Banda locally for testing, reachable from the LAN - Podman machine, kind cluster, sandbox image, API and web dev servers, sign-in. Use when asked to run, start, restart, test or screenshot the app, or when the UI or API is down.
---

# Run Banda locally

Run from the repo root. Each task can be run again to restart.

```sh
mise run up     # everything: Podman machine, kind cluster, API (:8787, preview :8788), web (:5173)
mise run down   # stops the servers and the kind node; the shared Podman machine keeps running
```

`up` prints the URL, on the LAN address. Use that one on this machine too: the sign-in cookie belongs to it. Sign in as `alice@example.com`, `bob@…` or `carol@…`, password `password`. The first `up` takes several minutes.

Stop it when you are done: the kind node takes memory and CPU from every project on the shared machine. For tests don't start it at all: `mise run e2e` brings its own small world, on a Mac without Podman.

[docs/development.md](../../../docs/development.md) has the rest: only this machine, rebuilding the image, the phone app, running one test.

## Rules

- Never run the real `claude` binary to test: it uses the user's personal subscription. `mise run e2e` has a fake agent.
- Never stop or restart `podman-machine-default` or another Podman machine without asking: other projects use them.

## Troubleshooting

Logs are in `/tmp/banda-run/` (`api.log`, `web.log`), an e2e run's in `/tmp/banda-e2e-<run>/`, which it prints.

| Symptom | Fix |
|---|---|
| Other devices can't connect | macOS firewall: allow incoming connections for `node`. If the LAN address changed, `mise run up`. |
| It stopped by itself | Nobody used it for `DEV_IDLE_HOURS`: `mise run up`. |
| Thread stuck in `starting` | `kubectl --context kind-banda -n banda get pods`; the pod is `t-<thread id>`. Check its logs and `api.log`. |
