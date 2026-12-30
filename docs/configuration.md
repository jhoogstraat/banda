# Configuration

The API reads its settings from environment variables. In a cluster the chart sets them from its [values](../deploy/helm/banda/values.yaml); one without a value of its own goes into `api.env`. In dev, put them before the task: `DEV_AUTH=1 mise run api`. A value that can't be read stops the API with an error. Installing is in [deployment.md](deployment.md).

What a team sets up in the app needs no setting: the GitHub App and GitLab applications ([usage](usage.md#github-and-gitlab)), secrets, and token audiences.

## Sign in

Any OIDC provider works. Register `$PUBLIC_URL/auth/callback` as its redirect URI.

| Variable | Chart | Meaning |
|---|---|---|
| `PUBLIC_URL` | `publicUrl`, or from `ingress.host` | Where browsers reach Banda, default `http://localhost:5173`. GitHub (`/github/…`) and GitLab (`/gitlab/callback`) return there too, and it is the issuer of [workload identity](#workload-identity). |
| `OIDC_ISSUER` | `oidc.issuer` | Issuer URL, which serves `/.well-known/openid-configuration`. Without it the API starts only with `DEV_AUTH=1`. |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | `oidc.clientId`, `oidc.clientSecret` | The client's credentials. |
| `OIDC_PROVIDER_NAME` | `oidc.providerName` | "Sign in with …" on Banda's sign-in page, default `SSO`. |
| `SESSION_SECRET` | `sessionSecret`, generated | Signs the session cookie. Empty: a random one, so sessions end when the API restarts. Changing it signs every browser out, but no phone ([when someone leaves](deployment.md#when-someone-leaves)). |
| `DEX_URL` | set with `dex.enabled` | A bundled [Dex](https://dexidp.io), e.g. `http://dex.banda.svc:5556`, whose issuer is `$PUBLIC_URL/dex` ([deployment](deployment.md#sign-in-with-the-bundled-dex)). |
| `APP_REDIRECTS` | | Addresses the [phone app](mobile.md#sign-in) may also sign in at: comma-separated, exact, `exp://` or `exps://`, e.g. an Expo tunnel's `exp://abc-anonymous-8081.exp.direct/--/signin`. Only needed for Expo Go on Android with an app loaded through a tunnel or published to an Expo project of your own. |
| `DEV_AUTH` | `api.devAuth` | `1` skips sign-in and trusts the `X-Banda-User` header (default user `dev`). For local experiments only. |

In dev, Dex has the users `alice`, `bob` and `carol` (`@example.com`), password `password`.

## The API

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | the dev Postgres | Your own Postgres instead of the chart's ([deployment](deployment.md#postgres)). |
| `ADDR` | `:8787` | Where the API and the runners' stream are served. |
| `PREVIEW_ADDR` | `:8788` | Where the Preview tab's origin is served. |
| `PREVIEW_URL` | Banda's host with that port | What browsers use for it (chart: `previewUrl`, or from `ingress.previewHost`). Keep it on Banda's site, another port or a sibling subdomain such as `preview.banda.example.com`: it signs in with a SameSite cookie. Previewed apps run code from the sandboxes, so outside a trusted LAN use https and a sibling subdomain ([risk 6](../PLAN.md#open-risks)). |
| `METRICS_ADDR` | none; the chart's `:9090` | Prometheus metrics at `/metrics` ([monitoring](deployment.md#monitoring)). |
| `WEB_DIR` | none; set in the image | Serves this web build. |
| `EXPO_PUSH` | off | `1`: alerts reach the phone app while it is closed, through Expo's push service, which can read their action and thread title ([mobile](mobile.md#notifications)). |
| `KUBE_CONTEXT` | the current one | The kubeconfig context of an API outside the cluster; mise sets `kind-banda`. |
| `WATCH_BUFFER` | `256` | Events a thread's stream may lag behind before it catches up from the database. |

`TEST_…` variables are for the tests; `cmd/api/main.go` says what they do.

## Environments

Settings apply from an environment's next start, volume sizes and classes to volumes made afterwards.

| Variable | Default | Meaning |
|---|---|---|
| `IDLE_SUSPEND_AFTER` | `30m` | An environment pauses after this long without activity. |
| `IDLE_SWEEP_EVERY` | `1m` | How often the API looks for what to pause or delete. |
| `LOGIN_IDLE_AFTER` | `10m` | The same for a login environment without a terminal. |
| `START_DEADLINE` | `10m` | How long a start may take before it fails with what Kubernetes last said. A runner that connects later still rescues the thread. |
| `DELETE_SETTLED_AFTER` | `168h` | A settled thread's environment is deleted after this, if all its work is on origin. |
| `DELETE_IDLE_AFTER` | `720h` | The same for any paused thread without activity; `0` never. |
| `MAX_SUBTHREAD_DEPTH` | `3` | How deep agents' sub-threads nest. |
| `MAX_AGENT_THREADS` | `8` | How many threads started by agents run at once per person. A finished one counts until it pauses. |
| `OVERLAP_WINDOW` | `168h` | How recently two threads must have changed to count as overlapping; `0` turns that off. |

What each may take, as Kubernetes quantities. [Sizing](deployment.md#sizing) says what they are based on. Requests are 50m CPU and 128Mi memory and scratch, so a limit can't be lower.

| Variable | Chart (`sandboxes.`) | Default | Limits |
|---|---|---|---|
| `SANDBOX_CPU`, `SANDBOX_MEMORY` | `cpu`, `memory` | `4`, `8Gi` | a thread's pod |
| `SANDBOX_SCRATCH` | `scratch` | `10Gi` | its disk outside the volumes |
| `SANDBOX_HOME_SIZE` | `homeSize` | `10Gi` | its volume: the checkout and home directory |
| `LOGIN_CPU`, `LOGIN_MEMORY`, `LOGIN_SCRATCH` | `login.cpu`, `.memory`, `.scratch` | `1`, `1Gi`, `1Gi` | a login environment |
| `CLAUDE_VOLUME_SIZE` | `claudeVolumeSize` | `1Gi` | each person's Claude Code login and config |

Where they run:

| Variable | Chart | Meaning |
|---|---|---|
| `CLAUDE_VOLUME_STORAGE_CLASS` | `sandboxes.claudeVolumeStorageClass` | For more than one node: a StorageClass many nodes can mount at once, for the Claude volumes. Empty: ReadWriteOnce in the default class, and a person's environments on their subscription share one node. Check the class and set it before people log in ([volumes](deployment.md#volumes)). One the cluster doesn't have shows only on the first environment, which waits for its volume. |
| `SANDBOX_NODE_SELECTOR` | `sandboxes.nodeSelector` | Keeps environments on nodes with these labels: `label=value`, comma-separated. Empty: any node. Useful when nodes differ in size: requests are so small that the scheduler can't tell which node has room. |
| `SANDBOX_NAMESPACE`, `SANDBOX_IMAGE`, `RUNNER_API_URL` | set by the chart | Where sandboxes run, their image, and where their runners reach the API. |
| `SANDBOX_EGRESS_ALLOW` | `egressAllow` | Private ranges sandboxes may reach, see below. |

## Sandbox isolation

Sandboxes run the repository's code and the agent, so NetworkPolicies let them reach only DNS, the internet over IPv4 and the API's runner port, and let nothing connect to them. The chart installs them; the cluster's CNI has to enforce them, and `podCIDR` has to be the cluster's pod network.

Private networks, such as production or a private git host, stay closed until `SANDBOX_EGRESS_ALLOW` lists them: comma-separated CIDRs (`10.20.0.0/16,10.30.1.5/32`; NetworkPolicies can't name hosts). The API applies them when it starts, as the policy `sandboxes-allow`; empty removes it.

**Everything in an allowed range is open**, except Postgres, Dex and the API, which refuse sandboxes themselves. So allow only what agents need. A range over the cluster's own networks opens its other pods, NodePorts and the Kubernetes API (without a token). In dev, one over `host.containers.internal` (192.168.127.254) opens the Mac's ports.

For a production Kubernetes cluster, keep it apart from Banda's, put a kubeconfig for it in a secret (better one with [workload identity](#workload-identity)) and allow its API server's address if that is private. Don't give sandboxes a service account in Banda's cluster.

What the network can't protect from is in [PLAN.md, open risks](../PLAN.md#open-risks).

## Self-hosted forges

github.com and gitlab.com are known. `FORGE_HOSTS` names others: `FORGE_HOSTS=git.corp.example=gitlab,ghe.corp.example=github`.

- **A port** other than the scheme's default makes it another server: name it with the port (`git.corp.example:8443=gitlab`). A repository URL with a port matches only that, so no token goes to another server on the same host.
- **https** is needed, with a name that both the API and the sandboxes resolve.
- **A private certificate authority** has to be trusted on both sides: set `SSL_CERT_FILE` on the API, and build a `SANDBOX_IMAGE` on Banda's with the authority added (`update-ca-certificates`). Claude Code refuses one whose certificate isn't marked as an authority (`CA:TRUE`).
- **A private address** also has to be in `SANDBOX_EGRESS_ALLOW`, or git in the sandboxes can't reach it.

`PULL_REQUEST_POLL` (default `30s`) is how often the API asks for a pull request someone has open; others ten times less often.

## Team Console identity

A thread can run Claude Code on the team's Claude Console account instead of its owner's login, so that teammates can run the agent there ([usage](usage.md#teammates)). It uses Anthropic's [Workload Identity Federation](https://platform.claude.com/docs/en/manage-claude/workload-identity-federation): the CLI in the pod exchanges Banda's 15-minute identity token for a Console token, so no API key enters a pod.

1. In the Console, under **Settings › Workload identity federation**, choose **Connect workload › Custom OIDC**. You need the admin or owner role.
2. Issuer URL `PUBLIC_URL`. Its discovery must be on public https, port 443. Otherwise use JWKS mode `inline` with the keys from `$PUBLIC_URL/.well-known/jwks.json`, and update them when Banda's keys rotate.
3. A rule with audience `https://api.anthropic.com`, subject `user:*` or a narrower prefix, scope `workspace:developer`, lifetime 600 s, for a service account that is a member of the workspace.
4. Set these on the API (`api.env` in the chart):

| Setting | Value |
|---|---|
| `CLAUDE_TEAM_RULE_ID` | The rule, `fdrl_…` |
| `CLAUDE_TEAM_ORGANIZATION_ID` | The organization's id |
| `CLAUDE_TEAM_SERVICE_ACCOUNT_ID` | The service account, `svac_…` |
| `CLAUDE_TEAM_WORKSPACE_ID` | Only for a rule on several workspaces |

Usage is billed to the rule's workspace. A linked Team plan's monthly API credits cover `claude -p` "with an API key from your linked Claude Console organization"; Anthropic's page doesn't say whether that includes federated tokens, so check the balance after a first turn. Team credits are pooled, capped at $500 a month, and expire with the billing cycle.

## Workload identity

Banda is an OIDC issuer of short-lived tokens for each running thread, as GitHub Actions is for its jobs. A secret manager or cloud that trusts Banda gives a thread's agent access as its owner, so the team fetches secrets at run time instead of pasting them into Settings. It is off until someone adds an audience under **Settings › Workload identity**, which also has the recipes below filled in with this Banda's values and your email.

- **Issuer**: `PUBLIC_URL` without a trailing slash. Discovery is at `/.well-known/openid-configuration`, the public keys at `/.well-known/jwks.json`, both without a sign-in.
- **Who has to reach it**: AWS and Google Cloud fetch it over the internet, on https with a valid certificate. Google Cloud refuses self-signed ones; AWS needs a thumbprint for a CA it doesn't know, and a provider URL without a port. Kubernetes needs https but takes a private CA (`certificateAuthority`), as do OpenBao/Vault (`oidc_discovery_ca_pem`, `jwks_ca_pem`) and Infisical (**CA Certificate**). A vault can also use plain http, or the keys themselves.
- **Tokens**: one per audience in every running thread, at `/run/banda/id-tokens/<audience>` (without the scheme; characters other than letters, digits, `.`, `_` and `-` become `_`). In memory, valid 15 minutes, renewed every 5 and within seconds of a change. `BANDA_ID_TOKEN_DIR` names the folder.
- **Claims**: `iss`, `aud`, `sub` (`user:<owner's email>`), `iat`, `nbf`, `exp`, `jti`, `email`, `email_verified` (always `true`), `thread`, `repo` (`github.com/acme/api`, or with a port `git.example:2222/acme/api`; empty without a repository, for a local one, and for one with unusual characters) and `branch`. After a handoff the next token names the new owner.
- **Whom they name**: the owner's sign-in email. No tokens if the provider says it isn't verified, if another Banda user has the same one, or without an email; the thread's chat says why. A provider that doesn't send `email_verified` (Entra ID) is trusted.
- **Bind policies to `aud` and to `sub` or `email`**, and `email_verified` where the target can. `repo` and `branch` only narrow: anyone signed in can create a thread naming any repository, so a policy on `repo` alone admits every teammate.
- **Keys**: RS256, in the Secret `banda-identity`; [rotating them](deployment.md#rotating-the-identity-keys).

A target on a private address also has to be in `SANDBOX_EGRESS_ALLOW`.

| Target | How it trusts Banda | In the thread |
|---|---|---|
| OpenBao / Vault | `bao auth enable jwt`, `auth/jwt/config` with `oidc_discovery_url` and `bound_issuer` (or `jwt_validation_pubkeys`, the PEM keys Settings shows, when the vault can't reach Banda or the issuer is plain http, where discovery would let anyone on the path swap the keys), a role with `bound_audiences`, `user_claim=email` and `bound_claims` on `email_verified` and `repo`, and a policy templated on the entity alias (the email) so each person reads their own path | `bao write auth/jwt/login role=banda jwt=@/run/banda/id-tokens/<audience>`; `BAO_ADDR` as a team secret; `mise use -g openbao` in `.banda/setup.sh`, as thread images have no `bao` |
| Infisical | A machine identity with OIDC Auth: discovery URL and issuer `PUBLIC_URL`, subject `user:<email>`, the audience, optionally the `repo` claim. Set its Access Token TTL: the default is 30 days | `infisical login --method=oidc-auth --machine-identity-id=… --jwt="$(cat <file>)"` (`--oidc-jwt` is the deprecated name); `mise use -g infisical` in `.banda/setup.sh`, `INFISICAL_API_URL` as a team secret for a self-hosted one |
| AWS | An IAM OIDC provider for the issuer with the audience as client ID, a role whose trust policy checks `<host>:aud` and `<host>:sub`, and an inline policy as narrow as the work (the recipe: `secretsmanager:GetSecretValue` on `secret:users/<email>/*` and `secret:team/*`) | `AWS_ROLE_ARN` and `AWS_WEB_IDENTITY_TOKEN_FILE=<file>` as personal secrets: the SDKs and CLI refresh by themselves |
| Google Cloud | A Workload Identity Federation pool and OIDC provider (issuer, allowed audience, `google.subject=assertion.sub`, an attribute condition on `email_verified` and `repo`), `secretAccessor` on single secrets (not the project) for `principal://…/subject/user:<email>`, or `principalSet://…/banda/*` for a team secret | A credential config file with `--credential-source-file=<file>`: no secret in it, but keep it out of the repository. Its content as the team secret `GOOGLE_CREDENTIAL_CONFIG`, written to `~/.config/banda/gcp.json` by `.banda/setup.sh`, and `GOOGLE_APPLICATION_CREDENTIALS` pointing there as a team secret |
| Kubernetes | Structured authentication (`--authentication-config`, 1.30+): the issuer, the audience, username from `email` with the prefix `banda:`, validation rules on `email_verified` and `repo`; RBAC on `banda:<email>` | A kubeconfig with `tokenFile: <file>`, kept out of the repository the same way: the team secret `KUBECONFIG_YAML`, written to `~/.config/banda/kubeconfig` by `.banda/setup.sh`, and `KUBECONFIG` pointing there; `mise use -g kubectl` in the same script |

**What was tried** (2026-10-30, from real threads, on a dev cluster with a throwaway CA): OpenBao 2.7.2, Kubernetes 1.37 and a self-hosted Infisical. Own and team paths were allowed; someone else's, a wrong audience, a wrong repository, a bad signature and an expired token were refused. OpenBao and Kubernetes also went through a key rotation. **AWS and Google Cloud have not run**: those recipes are only compared with the providers' documentation.

A verifier may take a token briefly past `exp`: OpenBao still did 5 seconds after and not after 60, and AWS documents up to 5 minutes. The agent can read the tokens and whatever they fetch ([risk 5](../PLAN.md#open-risks)).
