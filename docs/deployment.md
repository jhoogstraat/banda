# Deployment

How to install Banda on a cluster a team shares, upgrade it and keep it running. Every setting is in [configuration.md](configuration.md); for a try on your own machine see the [README](../README.md#try-it-on-your-machine).

"Install" was followed word for word on a fresh kind cluster. The rest was rehearsed on a 2-node kind cluster (Calico with `podCIDR` set, ingress-nginx and Traefik, kube-prometheus-stack, the fake agent).

## Install

You need:

- **A Kubernetes cluster** with a CNI that enforces NetworkPolicy (Calico, Cilium; kind's kindnet does) and a default StorageClass (`kubectl get storageclass`). For more than one node read [Volumes](#volumes) first.
- **An ingress controller** and its IngressClass name (`kubectl get ingressclass`). ingress-nginx and Traefik are rehearsed. ingress-nginx was retired upstream in March 2026 and gets no more security fixes, so take Traefik or another maintained one for a new cluster.
- **Two hostnames** pointing at it, e.g. `banda.example.com` and `preview.banda.example.com` (the Preview tab; a sibling or subdomain of the first), and a TLS Secret covering both in the namespace `banda` (`kubectl create namespace banda` first), from cert-manager or `kubectl -n banda create secret tls banda-tls --cert=... --key=...`.
- **Your cluster's pod network**, e.g. `kubectl cluster-info dump | grep -m1 -o -- '--cluster-cidr=[^"]*'` (a node's `spec.podCIDR` is only its slice).
- **Your organization's agreement to Anthropic's Commercial Terms**: running Claude Code in hosted sandboxes requires it ([legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)). A Claude Team or Enterprise plan or an API account is under them. Each person still logs in with their own subscription or API key. In the EEA and Switzerland that subscription is a Team or Enterprise seat, not Pro, Max or Ultra ([research](research/claude-terms.md#decision-2026-10-24)).
- **An OIDC provider** with a client for Banda and the redirect URI `https://banda.example.com/auth/callback`; or none, with the bundled Dex below.

1. The [agent-sandbox](https://github.com/kubernetes-sigs/agent-sandbox) controller, which is cluster-wide and not part of the chart:

   ```sh
   kubectl apply -f https://github.com/kubernetes-sigs/agent-sandbox/releases/download/v1.0.8/sandbox.yaml
   ```

2. A values file, `banda.values.yaml` (every value: [values.yaml](../deploy/helm/banda/values.yaml); the API's settings: [configuration.md](configuration.md), through `api.env`):

   ```yaml
   podCIDR: 10.42.0.0/16
   ingress:
     enabled: true
     className: nginx
     host: banda.example.com
     previewHost: preview.banda.example.com
     tlsSecret: banda-tls
   oidc:
     issuer: https://login.example.com
     clientSecret: ...
     providerName: Acme # "Sign in with Acme"
   ```

   Without a provider, replace `oidc` with the bundled Dex and a user per teammate. The API serves it at `https://banda.example.com/dex`, so it needs no host of its own ([below](#sign-in-with-the-bundled-dex)). The password hash is bcrypt: `htpasswd -nbBC 10 "" <password> | cut -d: -f2`; `userID` is any unique string, e.g. from `uuidgen`.

   ```yaml
   dex:
     enabled: true
     users:
       - {email: ann@example.com, username: ann, userID: 1f0c2a52-..., hash: "$2y$10$..."}
   ```

3. The chart, released to `oci://ghcr.io/jhoogstraat/charts/banda` with the images `ghcr.io/jhoogstraat/banda-api` and `banda-sandbox` (amd64 and arm64) of the same version. The session secret, both Postgres passwords and Dex's client secret are generated on install and kept on upgrades.

   ```sh
   helm install banda oci://ghcr.io/jhoogstraat/charts/banda -n banda --create-namespace -f banda.values.yaml
   kubectl -n banda rollout status deployment/banda-api
   ```

4. Open `https://banda.example.com` and sign in. Before the first thread, each teammate connects Claude Code once (**Connect** above the composer): it opens Claude Code's login in a terminal, and the login is shared by all their threads. Then [usage.md](usage.md). Each thread's pod starts in the namespace `banda`: `kubectl -n banda get pods`.

### Without Helm

Every release has `banda.yaml`, the chart rendered with its defaults. `deploy/kustomize/base` inflates the chart for Kustomize, and `deploy/kustomize/example` patches it for a real cluster. Neither can keep generated secrets, so both read their settings from a Secret you create first:

```sh
kubectl create namespace banda
kubectl -n banda create secret generic banda-api --from-literal=SESSION_SECRET=$(openssl rand -hex 32) \
  --from-literal=POSTGRES_PASSWORD=$(openssl rand -hex 16) --from-literal=POSTGRES_API_PASSWORD=$(openssl rand -hex 16) --from-literal=OIDC_ISSUER=... --from-literal=OIDC_CLIENT_ID=... --from-literal=OIDC_CLIENT_SECRET=...
kubectl -n banda apply -f https://github.com/jhoogstraat/banda/releases/latest/download/banda.yaml
```

- The Secret's settings apply where the manifest sets none. It sets `PUBLIC_URL` to `http://localhost:8787` (a port-forward) and `SANDBOX_IMAGE` to the release's, so patch the first for an ingress and add the Ingress, as the example overlay does.
- Apply an overlay with `kubectl kustomize --enable-helm <overlay> | kubectl -n banda apply -f -`. The `-n` matters: what a chart inflated has no namespace and would land in `default`.
- For the bundled Dex, an overlay inflates the chart itself with its values, as `deploy/kustomize/kind` does, with `api.existingSecret: banda-api`, `dex.enabled` and `dex.users`. The Secret then needs only `OIDC_CLIENT_SECRET` of the OIDC settings.

## Upgrade

```sh
helm upgrade banda oci://ghcr.io/jhoogstraat/charts/banda -n banda -f banda.values.yaml --version <new>
```

Without Helm, apply the new release's `banda.yaml` or your overlay on the new chart.

Settings, generated secrets, volumes and everyone's threads stay, and the API migrates the database when it starts. A turn that runs meanwhile is lost, as with any restart of the API, and its thread says so. There is no way back to the old release without a dump of the database, so [make one](#backups) first.

**From 1.3.0** nothing else has to be done on the cluster. The database only gets two columns that 1.3.0 ignores, so going back to it needs no dump. What people notice:

- **A message says when it is the first on another model or effort**, in a note under it such as `high → xhigh`. The phone app shows it once you [publish it](development.md#the-phone-app); until then the old one works as before.

**From 1.2.0** there is this, too; going back to it needs no dump either:

- **The agent no longer reads what people say to each other** in a thread. Such messages are marked "Hidden from agent" from then on. Older ones aren't, and agents can still look them up; after going back to 1.2.0 they can look up all of them.
- **An agent starts at most 10 turns in another thread** until a person posts in either.
- **The phone app runs on Android, too.** [Publish it](development.md#the-phone-app) once the server runs the release: on 1.2.0 it would call messages hidden that the agent reads.
- **Behind an ingress of your own**, turn off the buffering of responses, or lists and chats update late. The chart's annotations do so for nginx.

**From 1.1.0** there is this, too:

- **Environments start again on the new sandbox image**: running ones as soon as the API is back, paused ones when they are next used.
- **That image has Node 26** where 1.1.0's had 20, **and no `corepack`**. A repo or setup script that needs another Node, or pnpm or yarn, names it in its mise config.
- **Claude Code is 2.1.358 and new threads start on Opus 5.6.** Threads and saved defaults that name 5.5 keep it. On a Claude Enterprise plan an admin has to turn the 5.6 models on first.
- **Open browser tabs** load the new version by themselves.
- **A turn's cost is its own now.** 1.1.0 showed what the session had cost so far, and turns from before the upgrade keep that number. The first turn after it can show $0.00.
- **The phone app has to be published with the server**: the old one doesn't understand the new server. Run `mise run mobile-publish` from the release's checkout ([development](development.md#the-phone-app)); phones load it at the next start of the app.

## What runs where

| Piece | From | Notes |
|---|---|---|
| `banda-api` | the chart | Serves the web app and creates sandboxes, volumes, Secrets and one NetworkPolicy. One replica. |
| Postgres | the chart, or your own | See [Postgres](#postgres). |
| Sign-in | your OIDC provider, or the chart's Dex | Dex has static users, for demos and small teams. |
| agent-sandbox controller | upstream, applied once by hand | Cluster-wide, so not in the chart. |
| Sandbox image | `ghcr.io/jhoogstraat/banda-sandbox` | Every node must be able to pull it. The DaemonSet `banda-prepull` does so ahead of time, so no one's start waits for it (`sandboxes.prepull`). |

Each thread adds a Sandbox, its pod, a token Secret and a volume; each person a Claude volume, Secrets, and a login environment while they connect. Pausing removes the pod.

### Not chosen

- **Docker or Podman Compose:** the sandboxes need a cluster with the agent-sandbox controller anyway. Compose doesn't run the part that matters.
- **Plain manifests:** image names, hosts, storage, the pod network and passwords differ per cluster, and `sed` doesn't scale.
- **Kustomize alone:** an open-source install needs values a stranger can set without learning the manifests.
- **An operator:** Banda has one instance per team, and its dynamic part is already reconciled by agent-sandbox and the API.
- **The controller in the chart, or in a hook:** it is shared with anything else using agent-sandbox, and a hook would need cluster-admin from a release that otherwise needs one namespace.

Argo CD and Flux take the chart or an overlay as they are.

## Before a team relies on it

- **Copy the dumps off the cluster** ([Backups](#backups)).
- **Set `podCIDR`** to your cluster's: the ingress policies tell sandboxes from browsers by it.
- **Set the kubelet's `podPidsLimit`** (`deploy/kind.yaml` uses 4096). The chart can't, and without it one sandbox's fork bomb takes all of a node's PIDs.
- **Read [Volumes](#volumes) and [Sizing](#sizing)**, the first one before anyone logs in.
- **One replica** of the API is all there can be. Its restart also restarts every thread's runner, which resumes on its own. Several in a row trip Kubernetes' back-off: a thread can then show its last status with no runner behind it for up to 5 minutes.
- **Read the [open risks](../PLAN.md#open-risks).**

## Postgres

The bundled one (`postgres.enabled`, default) has two roles:

- **`banda`**, the superuser, whose password is in the Secret `banda-postgres`. You reach it with `kubectl -n banda exec postgres-0 -- psql -U banda`, without a password.
- **`banda_api`**, what the API connects as. It owns the database `banda` and so runs the migrations, but isn't a superuser. The API pod's init container makes it at every start and hands it whatever in that database someone else owns.

With `api.existingSecret` both passwords (`POSTGRES_PASSWORD`, `POSTGRES_API_PASSWORD`) are in that Secret, whose keys all reach the API's environment.

**Your own** (`postgres.enabled=false` and `DATABASE_URL`): Postgres 13 or later, and a role that owns its database and isn't a superuser. For point-in-time recovery and failover, take [CloudNativePG](https://cloudnative-pg.io) or a managed database.

### Backups

A CronJob dumps the database every night (`postgres.backup`, default 03:00 UTC) to the volume `postgres-backup` and keeps the newest 7. Helm keeps that volume on uninstall. A dump now:

```sh
kubectl -n banda create job --from=cronjob/postgres-backup backup-now
```

The volume is on the same cluster, so copy dumps somewhere else: `kubectl -n banda cp postgres-0:/backup/<dump> <dump>`.

Restore into a scratch database, check it, then swap it in, keeping the old one:

```sh
kubectl -n banda exec postgres-0 -- ls -t /backup   # newest first
kubectl -n banda exec postgres-0 -- psql -U banda -c "CREATE DATABASE banda_restore OWNER banda_api"
kubectl -n banda exec postgres-0 -- pg_restore -U banda -d banda_restore --no-owner --role=banda_api --exit-on-error /backup/banda-<time>.dump
kubectl -n banda exec postgres-0 -- psql -U banda -d banda_restore -c "select count(*) from threads"
kubectl -n banda scale deployment/banda-api --replicas 0
kubectl -n banda exec postgres-0 -- psql -U banda -d postgres -c "ALTER DATABASE banda RENAME TO banda_old" -c "ALTER DATABASE banda_restore RENAME TO banda"
kubectl -n banda scale deployment/banda-api --replicas 1
```

Drop `banda_old` once the restored one is right. A dump copied in from elsewhere goes through `kubectl -n banda exec -i postgres-0 -- pg_restore ... < <dump>` instead (pg_restore reads standard input).

## Sign-in with the bundled Dex

`dex.enabled` is all it needs. The API serves Dex at `$PUBLIC_URL/dex` and reaches it directly inside the cluster, since a pod may not reach its own public host. So there is one public origin, no extra ingress rule, and it works behind a port-forward.

## When someone leaves

Removing them from the identity provider stops new sign-ins. What they have already runs out by itself: a browser's session within 7 days, a phone's within 30 of its sign-in. To end both at once, change `SESSION_SECRET` (which signs every browser out, theirs included), and delete their phones and push subscriptions while the API is stopped: a browser that is still signed in could add both again. Stopping it also ends the streams they have open:

```sh
kubectl -n banda exec postgres-0 -- psql -U banda -d banda -c "SELECT id, name, email FROM users"
kubectl -n banda patch secret banda-api --type merge -p "{\"stringData\":{\"SESSION_SECRET\":\"$(openssl rand -hex 32)\"}}"
kubectl -n banda scale deployment/banda-api --replicas=0
kubectl -n banda wait --for=delete pod -l app=banda-api --timeout=2m
kubectl -n banda exec -i postgres-0 -- psql -U banda -d banda -v ON_ERROR_STOP=1 -v who=<id> <<'SQL'
DELETE FROM app_sessions WHERE user_id = :'who';
DELETE FROM push_subscriptions WHERE user_id = :'who';
SQL
kubectl -n banda scale deployment/banda-api --replicas=1
```

`SESSION_SECRET` alone doesn't sign phones out: their tokens aren't signed with it.

## Rotating the identity keys

Workload identity tokens ([configuration](configuration.md#workload-identity)) are signed with the keys in the Secret `banda-identity` in the sandbox namespace, each named `<unix seconds>.pem` after when it starts signing. The API reads the Secret when it starts, publishes every key in it and signs with the newest that is due. To rotate without breaking verifiers that cache the keys:

```sh
NS=banda                              # SANDBOX_NAMESPACE
FROM=$(( $(date +%s) + 3600 ))        # signs from an hour from now
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$FROM.pem"
kubectl -n $NS patch secret banda-identity --type merge \
  -p "{\"data\":{\"$FROM.pem\":\"$(base64 < "$FROM.pem" | tr -d '\n')\"}}"
rm "$FROM.pem"
kubectl -n $NS rollout restart deployment/banda-api   # publishes the new key at once
```

Without the restart the new key never signs. It also restarts running threads' runners, which reconnect by themselves; tokens stay in the pods meanwhile.

- **Verifiers that copied the keys** (`jwt_validation_pubkeys` in OpenBao/Vault, the team's Console identity in `inline` mode) need the new one before `$FROM`: Settings shows both, so run its step again. Those that use discovery or `jwks_url` need nothing.
- **Keep the old key for at least 20 minutes after `$FROM`**: its last tokens live 15 minutes, and verifiers may cache the keys for 5.

Then remove it, restart, and run Settings' step once more where the keys were copied:

```sh
kubectl -n $NS patch secret banda-identity --type json -p '[{"op":"remove","path":"/data/<old>.pem"}]'
kubectl -n $NS rollout restart deployment/banda-api
```

Deleting the Secret makes the API create a new key on its next start, which signs at once: tokens of the old key stop verifying and verifiers that copied the keys need the new one. Do that only if a key leaked.

## GitHub App

Settings creates the team's GitHub App ([usage](usage.md#the-github-app)) and keeps it in the Secret `banda-github-app` in the release's namespace. For GitOps, or an app you already have, create that Secret yourself:

| Key | Value |
|---|---|
| `host` | `github.com` (default) or a GitHub Enterprise Server host named in `FORGE_HOSTS` as `github` |
| `app-id` | The app's numeric id |
| `slug` | Its name in URLs (`https://<host>/apps/<slug>`) |
| `client-id`, `client-secret` | Its OAuth client, for users connecting |
| `private-key` | A private key of the app, PEM |

```sh
kubectl -n banda create secret generic banda-github-app --from-literal=app-id=123456 --from-literal=slug=banda-acme \
  --from-literal=client-id=Iv23li... --from-literal=client-secret=... --from-file=private-key=banda-acme.private-key.pem
```

Give the app these permissions: contents and workflows read and write, metadata read, pull requests read and write, checks and commit statuses read. Callback URL `$PUBLIC_URL/github/callback`, "Expire user authorization tokens" on, no webhook. Make it an organization's: its owner reaches every repository it is installed on.

## GitLab application

Settings keeps each host's application ([usage](usage.md#gitlab)) in the Secret `banda-gitlab-app-<host>`, for a `host:port` in `FORGE_HOSTS` `banda-gitlab-app-<host>-<port>`. To make it by hand, create the application as Settings describes it, a group's with few Owners or the instance's, with the Redirect URI `$PUBLIC_URL/gitlab/callback`, Confidential, and only the scopes `api` and `write_repository`. Then:

```sh
kubectl -n banda create secret generic banda-gitlab-app-gitlab.com --from-literal=application-id=... --from-literal=secret=gloas-...
```

**For both forges:** Banda reads the Secret within 30 seconds of a change. Settings then shows the app as set up by the deployment, and nobody can replace it there. Another app in the Secret (`app-id` or `host`, `application-id`) ends everyone's connection to the old one; a renewed secret of the same app keeps them. A wrong GitLab secret shows only on the first connect. No pod mounts these Secrets, nor those with people's tokens (`banda-forge-<hash>`).

## Web push

Notifications go through the browsers' push services, so the API needs outbound https to `fcm.googleapis.com` (Chrome, Edge on Android), `*.push.services.mozilla.com` (Firefox), `*.push.apple.com` (Safari) and `*.notify.windows.com` (Edge on Windows), and with `EXPO_PUSH=1` to `exp.host` (the [phone app](mobile.md#notifications)). It honours `HTTPS_PROXY`. Without them notifications show only while Banda is open. iOS needs https with a trusted certificate.

The key is in the Secret `banda-push`, which the API makes on its first start. To replace it, delete the Secret and restart the API: browsers subscribe again on their next load, and get nothing until then.

## Sizing

Rule of thumb: **4 GiB of memory and 2 CPU per thread that builds at the same time**, and only disk for the rest. A 16 CPU, 32 GiB node carries about 6 such threads with room for the system. An idle running thread costs next to nothing, a paused one only disk. What the real `claude` process takes was not measured and comes on top, so check in your first week.

Measured in one sandbox pod (arm64, 8 CPU VM shared with other work) with the fake agent and Banda's own checkout, on the default limits:

| What the thread does | Memory, without page cache | Memory, with page cache | CPU | Processes |
|---|---|---|---|---|
| Idle, 5 threads side by side | 8 MiB | 10-19 MiB | under 0.01 | 12-16 |
| `mise install` (Go, Node, pnpm) | 41 MiB | 750 MiB | 0.1 | 36 |
| `pnpm install`, 13 s | 390 MiB | 1.6 GiB | 0.9 (peak 2.1) | 82 |
| `vite build`, 8 s | 1.5 GiB | 2.8 GiB | 2.1 | 68 |
| `go build`, cold, 40 s | 1.0 GiB | 3.1 GiB | 3.3 (peak 4) | 56 |
| `vite build` and `go build -a` together, 40 s | 2.5 GiB | 4.0 GiB | 3.9 (peak 4) | 102 |

For the chart's [`sandboxes:` values](configuration.md#environments) that means:

- **`cpu: 4`** is the limit that bites: compiles were throttled, nothing failed. Raise it for faster builds.
- **`memory: 8Gi`** left room: the peak was 4.1 GiB, about half of it page cache the kernel gives back. Measure a repo with heavier builds.
- **`homeSize: 10Gi`** held 2.2 GiB after all of it. `scratch: 10Gi` was barely touched.
- **Requests are tiny** (50m, 128 MiB), so the scheduler doesn't keep busy threads apart: nodes fill up by pod count, up to their limit (110 by default). Apply the rule above yourself, by node size or lower limits. Where nodes differ in size, `sandboxes.nodeSelector` keeps environments on the ones with room.
- **The rest of Banda is small:** with 5 running threads, the API took 53 MiB, Postgres 49 MiB, Dex 24 MiB.

## Volumes

| Volume | Holds | Mounted by | StorageClass |
|---|---|---|---|
| `home-t-<thread>` | the checkout and home directory; on an API key or the team's identity also Claude Code's config | that thread's pod | the default one (ReadWriteOnce) |
| `claude-<hash>` | a person's Claude Code login, config and transcripts | all their pods on their subscription, and their login environment, at once | `sandboxes.claudeVolumeStorageClass` (ReadWriteMany), or the default one (ReadWriteOnce) |

**On one node** there is nothing to set.

**On more nodes**, use a default class whose volumes attach to any node (a cloud disk, Ceph RBD, Longhorn), and set `sandboxes.claudeVolumeStorageClass` to one that many nodes can mount at once ([below](#shared-claude-volumes)). Every environment then runs wherever there is room, and a drained node's come back on another within seconds. Cloud disks live in one zone, so keep Banda's nodes in one zone.

**Without `claudeVolumeStorageClass`** a person's Claude volume can be mounted on one node only, so all their threads on their subscription share that node. Different people's still spread, and so do threads on an API key or the team's identity. It means:

- **Capacity:** when that node is full, the next thread waits for room.
- **Draining it:** they come back on another node once the last of them is gone, which may take up to 5 minutes: Kubernetes retries such a pod no more often.
- **Handoffs with node-local storage** work only if the recipient's pods run on the same node as the thread's volume, or the recipient has no Claude volume yet. Otherwise the thread never starts and says "Waiting for room on a node: … didn't match PersistentVolume's node affinity". Hand it back, or have the recipient fork it.

**Node-local storage** (local-path, kind's default, many on-prem clusters) keeps each thread on the node it first ran on. Draining that node means waiting for it, and losing it loses the volume: pushed work is on the forge, the rest is gone.

### Shared Claude volumes

Claude Code keeps a login valid by refreshing it under a lock in its config folder, and a refresh token works only once: two pods using the same one log the person out everywhere. So the class needs more than ReadWriteMany. A lock taken on one node must show on the others at once, and user 1000 must be able to write and set file modes. **Check a class before anyone logs in**; it takes a minute, uses no login and cleans up after itself:

```bash
deploy/check-shared-storage.sh <StorageClass>
```

It runs that protocol from two nodes against each other, far more often than Claude Code ever does, and ends with `OK` or what went wrong. What it said about NFS (csi-driver-nfs, Linux 6.19 on both ends, a 3-node kind cluster, December 2026):

| Mount options | Result |
|---|---|
| `nfsvers=4.0, noac, lookupcache=none` | OK: 2,700 refreshes from two nodes, none twice, a change on the other node within 0.2 s |
| `nfsvers=4.0`, with or without `actimeo=1` | Fails: a node reads the login file while its cache still names the one before it |
| `nfsvers=4.1`, whatever the caching | Fails: a lock could stay behind that no one held (the client reported "File exists" for the lock it had just made). Claude Code waits a minute for such a lock |

So for NFS, as a start:

```yaml
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata: {name: claude-nfs}
provisioner: nfs.csi.k8s.io # https://github.com/kubernetes-csi/csi-driver-nfs
parameters: {server: nfs.example.com, share: /banda, mountPermissions: "0777"} # user 1000 writes to it
mountOptions: [nfsvers=4.0, noac, lookupcache=none]
```

The volumes hold a login, settings and transcripts, so uncached access costs little. CephFS, Amazon EFS, Google Filestore, Azure Files over NFS and Longhorn's RWX volumes should do too, but none of them has been checked. Object storage mounted as a folder (mountpoint-s3, s3fs) can't: it has no real rename or lock. While that storage is away, no thread on a subscription can start or read its login.

The setting applies to Claude volumes made after it. One from before keeps working as it was, its owner's environments on one node. To move someone over, snooze their threads and close their login terminal, delete the volume (`kubectl -n banda delete pvc claude-<hash>`; the pods' label `banda.dev/user` has the hash) and have them log in again. Their threads carry on: the next prompt of each brings its conversation.

Two things were not checked: the real Claude Code refreshing a real login from two nodes, and the script on any storage but NFS.

## Ingress

Controllers cut a stream that is quiet for longer than their read timeout. The API sends a keepalive every 25 s, so any timeout above that works for Banda itself: a quiet thread page stayed on one stream for 11 minutes behind ingress-nginx (60 s) and Traefik. A previewed app's own WebSockets have no keepalive, so the chart sets ingress-nginx's timeouts to an hour. It also raises `proxy-body-size` to `64m`: a limit of your own must let 5 MB attachments and 64 MB preview requests through.

## Monitoring

The API serves Prometheus metrics at `:9090/metrics` (`api.metricsPort`, the `banda-api` Service's port `metrics`; no ingress routes it): `banda_threads{status}`, `banda_sandboxes{mode}` (running, suspended), `banda_runners_connected`, `banda_internal_errors_total` (each also logged as `internal error` with the call) and `banda_uptime_seconds`. Point a scrape job at it, or use the Prometheus operator:

```yaml
monitoring:
  serviceMonitor: {enabled: true, labels: {release: kube-prometheus-stack}}
  prometheusRule: {enabled: true, labels: {release: kube-prometheus-stack}}
```

`release` is what your Prometheus selects, by default the Helm release of kube-prometheus-stack; check with `kubectl get prometheus -A -o jsonpath='{.items[*].spec.serviceMonitorSelector}{.items[*].spec.ruleSelector}'`. Without a matching label the operator skips both resources and nothing says so: `banda-api` is then missing from Prometheus's Targets page.

Two alerts come with `prometheusRule`: `BandaInternalErrors`, when there was one in the last 10 minutes, and `BandaVolumeFull`, when a thread's, a person's Claude or Postgres's volume is fuller than `volumeFull` (0.9) for 15 minutes. The second reads the kubelet's `kubelet_volume_stats_*`, which some volume types don't report, kind's `local-path` among them: check with `count(kubelet_volume_stats_used_bytes)`. Logs go to stdout.

## Releases

A tag `v1.2.3` (`.github/workflows/release.yml`) builds both images for amd64 and arm64 and pushes them as `ghcr.io/<owner>/banda-api` and `banda-sandbox` with the tags `1.2.3`, `1.2` and `latest`, pushes the chart to `oci://ghcr.io/<owner>/charts/banda`, and creates a GitHub release with the chart and `banda.yaml`.

Afterwards name the new version in `deploy/kustomize/example`. A release that needs a new phone app publishes it (`mise run mobile-publish`, from the tag) once the team's server runs the release, not before: each works only with its own.
