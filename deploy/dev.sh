#!/usr/bin/env bash
# Local dev stack. Run through mise, which provides the tools and env:
#   mise run up        Podman machine, kind cluster, API and web (PUBLIC_HOST, default: LAN address)
#   mise run e2e       the end-to-end suite (web/e2e) with the fake agent, in a small world of its own
#   mise run e2e-kind  the same against the kind cluster, with the tests only a real one can run (@kind)
#   mise run test      Go's unit tests, with a Postgres of their own
#   mise run down      stop the servers and the kind node
#   mise run clean     delete sandboxes of threads untouched for CLEAN_HOURS (default 24)
set -euo pipefail
cd "$(dirname "$0")/.."
LOG=/tmp/banda-run
mkdir -p "$LOG"

export KUBE_CONTEXT=${KUBE_CONTEXT:-kind-banda} # e2e points it, and KUBECONFIG, at a cluster of its own
kc() { kubectl --context "$KUBE_CONTEXT" "$@"; }
free() { lsof -tiTCP:"$1" -sTCP:LISTEN | xargs kill 2>/dev/null || true; }
# start <log name> <cmd...>: run detached in a process group of its own, so it outlives this script and the harness,
# and stop ends all of it.
start() { local name=$1; shift; group nohup "$@" >"$LOG/$name.log" 2>&1 </dev/null & PID=$!; disown; }
group() { exec perl -e 'setpgrp; exec @ARGV or die "$ARGV[0]: $!\n"' "$@"; }
stop() { local p; for p in "$@"; do kill -- "-$p" 2>/dev/null || true; done; }
# until_ok <log name> <cmd...>: retry for 5 minutes, fail early if the last started server died.
until_ok() {
	local name=$1; shift
	local end=$((SECONDS + 300))
	while [ $SECONDS -lt $end ]; do
		"$@" >/dev/null 2>&1 && return
		kill -0 "$PID" 2>/dev/null || { tail -20 "$LOG/$name.log"; echo "$name exited" >&2; exit 1; }
		sleep 0.03
	done
	echo "timed out: $*" >&2; exit 1
}
listening() { lsof -tiTCP:"$1" -sTCP:LISTEN; }

# What the tests make once and keep.
CACHE=${XDG_CACHE_HOME:-$HOME/.cache}/banda
chart_image() { sed -n "s/^  image: \(.*$1:.*\)/\1/p" deploy/helm/banda/values.yaml; } # with its version, which the tests run

# native <program> <version command>: whether the tests can do without a container for it, as mise has the version the
# chart runs (mise.toml).
native() {
	[ -z "${FORCE_CONTAINERS:-}" ] || return 1
	local want; want=$(chart_image "$1"); want=${want#*:}
	[[ " $(command "$@" 2>/dev/null | tr '\n' ' ') " != *[\ v]"${want#v}"[\ .]* ]] || return 0
	echo "$1 ${want#v} isn't here (mise install): using containers" >&2
	return 1
}
native_test() { native postgres --version; }
# On a Mac all of `mise run e2e` can, as deploy/fakekube does: that spares Podman's VM.
native_e2e() { [ "$(uname)" = Darwin ] && native_test && native dex version; }

C=${CONTAINER:-podman}
DEV_IMAGE=${SANDBOX_IMAGE:-localhost/banda-sandbox:dev}

# Podman on macOS runs one VM at a time, so Banda shares the default machine with other projects. The VM stays in the
# process group that started it, so it gets one of its own: cancelling this script must not end it for everyone.
machine() {
	[ "$C" = podman ] && [ "$(uname)" = Darwin ] || return 0
	[ "$(podman machine inspect podman-machine-default --format '{{.State}}')" = running ] ||
		(group podman machine start podman-machine-default) >&2 || true # another project may be starting it already
	for _ in $(seq 300); do podman info >/dev/null 2>&1 && return; sleep 0.2; done # its root socket comes a moment later
	echo "Podman doesn't answer" >&2; exit 1
}

# chart [<helm args>]: the chart (deploy/helm/banda) in kind's namespace banda with the kind values.
# Values set before (api.enabled, publicUrl) stay unless given again. --take-ownership and
# --force-conflicts adopt what kubectl applied before the chart existed.
chart() {
	helm --kube-context "$KUBE_CONTEXT" upgrade --install banda deploy/helm/banda -n banda --create-namespace --take-ownership --force-conflicts \
		--reset-then-reuse-values -f deploy/kustomize/kind/values.yaml --wait --timeout 5m "$@"
}

# policies <namespace>: the sandbox policies of the chart, for a namespace with sandboxes but no release.
policies() {
	helm template banda deploy/helm/banda -n "$1" --show-only templates/policies.yaml | kc -n "$1" apply -f - >/dev/null
}

# The host as sandboxes see it, for an API running here: Podman's host.containers.internal, or with
# Docker on Linux the gateway of kind's network, the node's default route (`docker network inspect kind`
# may list its subnets without a Gateway). HOST_IP overrides it (Docker Desktop). $1: another
# container to ask.
host_ip() {
	if [ -n "${HOST_IP:-}" ]; then echo "$HOST_IP"
	elif [ "$C" = podman ] && [ "$(uname)" = Darwin ]; then echo 192.168.127.254
	else $C exec "${1:-banda-control-plane}" ip -4 route show default | awk '{print $3; exit}'
	fi
}

# setup: the kind cluster with agent-sandbox, Postgres and Dex. Rerun it for a new version of any of them.
setup() {
	kind get clusters | grep -qx banda || kind create cluster --config deploy/kind.yaml
	kc apply -f https://github.com/kubernetes-sigs/agent-sandbox/releases/download/v1.0.8/sandbox.yaml
	# Each volume takes a helper pod; 4 workers (the default) can't keep up with parallel e2e runs. Nor can
	# the provisioner's 5 requests a second (it polls each helper pod): a thread's volumes took 25 s, not 3.
	local f
	for f in --worker-threads=16 --kube-client-qps=50 --kube-client-burst=100; do
		kc -n local-path-storage get deploy local-path-provisioner -o jsonpath='{.spec.template.spec.containers[0].command}' | grep -q -- "${f%=*}" ||
			kc -n local-path-storage patch deploy local-path-provisioner --type json -p '[{"op":"add","path":"/spec/template/spec/containers/0/command/-","value":"'"$f"'"}]'
	done
	dex
}
# The chart without the API; browsers reach Dex, its issuer on PUBLIC_HOST, through the web server.
dex() { chart --set api.enabled=false --set "publicUrl=http://${PUBLIC_HOST:-localhost}:5173"; }

cluster() {
	local clusters
	# A Podman that doesn't answer is no missing cluster: setup would apply this checkout's controller to it.
	clusters=$(kind get clusters 2>/dev/null) || { echo "kind can't reach the cluster's container engine" >&2; exit 1; }
	if ! grep -qx banda <<<"$clusters"; then
		setup
		# E2E_IMAGE (CI): the e2e suite brings its image, it needs no dev image.
		[ -n "${E2E_IMAGE:-}" ] || image "$DEV_IMAGE" base
	else
		$C start banda-control-plane >/dev/null
		for _ in $(seq 60); do kc get nodes >/dev/null 2>&1 && break; sleep 2; done
		kc -n agent-sandbox-system rollout status deployment/agent-sandbox-controller --timeout=300s
		kc -n banda rollout status statefulset/postgres --timeout=300s
		kc -n banda rollout status deployment/dex --timeout=300s
		# A node just started says of its pods what was true when it stopped.
		for _ in $(seq 120); do pg -c 'SELECT 1' >/dev/null 2>&1 && break; sleep 0.5; done
	fi
	# Its share of the machine: a burst of sandboxes once stalled the VM, and all projects in it.
	[ "$C" != podman ] || $C update --cpus 6 --memory 8g --memory-swap 8g banda-control-plane >/dev/null
	coredns
	host_api banda 8700 8999 # mise run api, and other checkouts' on ports of their own
}

# Pods here have no IPv6, so CoreDNS answers AAAA itself. Upstream it can hang: gvproxy, Podman's DNS on a
# Mac, can fail every AAAA after a change of network until the VM restarts, and each name a pod looks up then
# takes seconds per search domain. CoreDNS reloads its config within a minute.
coredns() {
	local corefile
	corefile=$(kc -n kube-system get configmap coredns -o 'jsonpath={.data.Corefile}')
	grep -q 'template IN AAAA' <<<"$corefile" && return
	corefile=$(sed 's/^\( *\)forward \. /\1template IN AAAA . {\n\1    rcode NOERROR\n\1}\n&/' <<<"$corefile")
	kc -n kube-system create configmap coredns --from-literal=Corefile="$corefile" --dry-run=client -o yaml | kc apply -f -
}

# host_api <namespace> <port> [<end port>]: lets the namespace's sandboxes reach an API on this machine,
# at host_ip, on that port only: Postgres, the kind API server and everything else on the host stay out
# of reach (the chart's policies).
host_api() {
	kc -n "$1" apply -f - >/dev/null <<EOF
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: host-api-$2}
spec:
  podSelector: {matchExpressions: [{key: banda.dev/sandbox, operator: Exists}]}
  policyTypes: [Egress]
  egress: [{to: [{ipBlock: {cidr: $(host_ip)/32}}], ports: [{port: $2${3:+, endPort: $3}}]}]
EOF
}

servers() {
	export PUBLIC_HOST=${PUBLIC_HOST:-$(ipconfig getifaddr en0 || echo localhost)}
	local h=$PUBLIC_HOST
	dex
	free 8787; free 8788; free 5173
	start web mise run web
	# The API discovers Dex through the web server, so it starts second.
	until_ok web curl -sf "http://$h:5173/dex/.well-known/openid-configuration"
	start api mise run api
	until_ok api listening 8787
	pkill -f '^bash deploy/dev.sh doze' || true
	start doze deploy/dev.sh doze
	curl -s -o /dev/null -w "web %{http_code}\n" "http://$h:5173/"
	curl -s -o /dev/null -w "login %{http_code} (302 expected)\n" "http://$h:5173/auth/login"
	echo "Open http://$h:5173 and sign in as alice@example.com / password. Logs: $LOG"
}

# mise run e2e [-- <Playwright args>]: the Playwright suite in web/e2e against a world of its own, so runs from
# several checkouts go side by side: a cluster, a database, Dex and two APIs on free ports (dev auth, and OIDC for the
# sign-in tests), serving the web build. <run> comes from the checkout's path. The cluster is one of three:
#   native (e2e on a Mac)  deploy/fakekube, Postgres and Dex as processes of the Mac: up in a second, no container, no VM
#   fake   (e2e)           the same three in containers banda-e2e-<run>*, on Linux, with FORCE_CONTAINERS=1 or without Postgres
#   kind   (e2e-kind)      a namespace banda-e2e-<run>-<pid> and a database in the kind cluster, as Banda is deployed
# E2E_KEEP=1 keeps the world until this checkout's next run.
e2e() {
	world=$1; shift
	run=$(printf %s "$PWD" | shasum | cut -c1-8)
	mkdir -p "/tmp/banda-e2e-$run"
	LOG=$(cd "/tmp/banda-e2e-$run" && pwd -P) db=banda_e2e_$run # its real path: Podman's VM has a /tmp of its own
	if [ -f "$LOG/pid" ] && kill -0 "$(cat "$LOG/pid")" 2>/dev/null; then
		echo "an e2e run of this checkout is still running (pid $(cat "$LOG/pid"))" >&2; exit 1
	fi
	reap
	rm -rf "${LOG:?}"/*.log "${LOG:?}/pods"
	echo $$ >"$LOG/pid"; : >"$LOG/groups"; echo "$world" >"$LOG/world"
	trap e2e_down EXIT
	trap 'exit 130' INT TERM HUP # also while Playwright runs: `wait` below lets them through
	program "$LOG/api" ./cmd/api & local api=$!
	web_ready >"$LOG/web.log" 2>&1 & local web=$!
	"world_$world"
	# The fixture repos (deploy/e2e-fixtures) at git://e2e-git/<name>.git.
	# shellcheck disable=SC2016
	kc -n "$ns" run e2e-git --image="$SANDBOX_IMAGE" --image-pull-policy=Never --port=9418 --expose --command -- sh -c \
		'cp -r "$1" git && shift && exec git daemon --reuseaddr "$@" --base-path="$PWD/git" --export-all "$PWD/git"' sh "${git[@]}" >/dev/null
	wait $api
	wait $web || { tail -30 "$LOG/web.log"; exit 1; }
	export DATABASE_URL=postgres://banda_api:banda@localhost:$pgp/$db SANDBOX_NAMESPACE=$ns WEB_DIR=web/build IDLE_SWEEP_EVERY=2s
	export SANDBOX_HOME_SIZE=1Mi CLAUDE_VOLUME_SIZE=1Mi # what e2e_volumes makes
	# Every thread on the plain repo writes hello1.txt: overlaps would tie all tests together. Their test turns them on.
	export OVERLAP_WINDOW=0
	DEV_AUTH=1 ADDR=:$p PREVIEW_ADDR=:$pp RUNNER_API_URL=http://$E2E_HOST:$p e2e_start api "$LOG/api"
	local api_pid=$PID
	PID=${dex_pid:-$api_pid} until_ok dex curl -sf "http://localhost:$dp/dex/healthz" # the OIDC API asks it as it starts
	# It shares the database but leaves sweeps to the main API, whose watchers see what they change.
	IDLE_SWEEP_EVERY=24h OIDC_ISSUER=http://localhost:$op/dex OIDC_PROVIDER_NAME=Dex DEX_URL=http://localhost:$dp OIDC_CLIENT_ID=banda OIDC_CLIENT_SECRET=banda-dev-secret \
		PUBLIC_URL=http://localhost:$op ADDR=:$op PREVIEW_ADDR=:$opp RUNNER_API_URL=http://$E2E_HOST:$op e2e_start oidc-api "$LOG/api"
	until_ok oidc-api curl -sf "http://localhost:$op/.well-known/openid-configuration"
	PID=$api_pid until_ok api curl -sf "http://localhost:$p/.well-known/openid-configuration"
	kc -n "$ns" wait --for=condition=Ready pod/e2e-git --timeout=120s >/dev/null
	echo "e2e world banda-e2e-$run ($world, up in ${SECONDS}s): API http://localhost:$p (log $LOG/api.log), OIDC API http://localhost:$op, Dex :$dp"
	export E2E_WORLD=$world E2E_API=http://localhost:$p E2E_OIDC_API=http://localhost:$op E2E_RUN=$run E2E_NAMESPACE=$ns E2E_DB=$db E2E_DIR=$LOG E2E_LOG=$LOG/api.log
	group pnpm -C web exec playwright test "$@" </dev/null & playwright=$!
	echo $playwright >>"$LOG/groups"
	wait $playwright || { echo "Logs: $LOG. Report: pnpm -C web exec playwright show-report" >&2; exit 1; }
}
e2e_start() { start "$@"; echo $PID >>"$LOG/groups"; }

# program <file> <package>: builds it there. One that didn't change keeps its file, whose time go build sets each time:
# what guards a Mac then checks it anew before it runs, for longer than all of this takes.
program() {
	local new=$LOG/build/${1##*/}
	mkdir -p "${1%/*}"
	go build -buildvcs=false -o "$new" "$2"
	cmp -s "$new" "$1" || install -m 755 "$new" "$1"
}

# web_ready: Playwright, its browser and the web build, unless what goes into that is as it was for the one there is.
web_ready() {
	local sum chromium
	pnpm -C web install --frozen-lockfile
	pnpm -C web exec playwright install chromium & chromium=$!
	sum=$(git ls-files -co --exclude-standard -z web ':!web/e2e' | xargs -0 shasum 2>/dev/null | shasum) || true
	[ "$(cat web/build/.sum 2>/dev/null)" = "$sum" ] || { pnpm -C web build && echo "$sum" >web/build/.sum; }
	wait $chromium
}

# ports: of the run's API, its preview, the OIDC API, its preview, Dex, Postgres, the fake cluster and the git server.
ports() { read -r p pp op opp dp pgp kp gp < <(node web/e2e/ports.ts 8); }
git=(/opt/e2e) # the fixture repos in the image, and options of git daemon

# kubeconfig: of the fake cluster.
kubeconfig() {
	export KUBECONFIG=$LOG/kubeconfig KUBE_CONTEXT=banda-e2e KUBECACHEDIR=$LOG/kube-cache E2E_CLUSTER=http://127.0.0.1:$kp
	cat >"$KUBECONFIG" <<EOF
{"apiVersion": "v1", "kind": "Config", "current-context": "$KUBE_CONTEXT", "contexts": [{"name": "$KUBE_CONTEXT", "context": {"cluster": "e2e", "user": "e2e"}}],
 "clusters": [{"name": "e2e", "cluster": {"server": "$E2E_CLUSTER"}}], "users": [{"name": "e2e", "user": {}}]}
EOF
}

# dex_config: Dex as the chart sets it up, in $LOG/dex.
dex_config() {
	mkdir -p "$LOG/dex"
	helm template banda deploy/helm/banda -f deploy/kustomize/kind/values.yaml --set "publicUrl=http://localhost:$op" --show-only templates/dex.yaml >"$LOG/dex/chart.yaml"
	sed -n '/^  config.yaml: |/,/^---/s/^    //p' "$LOG/dex/chart.yaml" >"$LOG/dex/config.yaml"
}

world_native() {
	local image=$LOG/image
	export SANDBOX_IMAGE=localhost/banda-sandbox:native E2E_HOST=127.0.0.1 E2E_PG E2E_PSQL E2E_SCHEMA='banda_schema STRATEGY FILE_COPY' # a clone
	ports
	kubeconfig
	ns=banda-e2e git=("$image/opt/e2e" "--listen=$E2E_HOST" "--port=$gp")
	E2E_PG=postgres://banda@localhost:$pgp
	PSQL=(psql -h localhost -p "$pgp")
	E2E_PSQL="${PSQL[*]}"
	local web=deploy/helm/banda/files/dex
	fakekube_env "$LOG"
	mkdir -p "$image/bin" "$image/opt" "$image/etc"
	program "$LOG/bin/fakekube" ./deploy/fakekube & local fakekube=$!
	program "$image/bin/runner" ./cmd/runner & local runner=$!
	program "$image/bin/claude" ./deploy/fake-claude & local claude=$!
	native_postgres "$LOG/pg" "listen_addresses=localhost" "port=$pgp" & local postgres=$!
	dex_config
	# The image: what the container's has beside the system (deploy/sandbox.Dockerfile).
	install -m 755 deploy/e2e-push "$image/bin/"
	clone "$(fixtures)" "$image/opt/e2e"
	deploy/e2e-gitconfig "$E2E_HOST" "$gp" >"$image/etc/gitconfig"
	cat >>"$image/etc/gitconfig" <<EOF
[url "git://$E2E_HOST:$gp/"]
	insteadOf = git://e2e-git/
[url "file://$image/opt/e2e/"]
	insteadOf = file:///opt/e2e/
EOF
	clone "$(dex_web)" "$LOG/dex/web"
	cp "$web"/*.html "$LOG/dex/web/templates/"
	mkdir "$LOG/dex/web/themes/banda"
	cp "$web/styles.css" "$web/schibsted-grotesk.woff2" "$LOG/dex/web/themes/banda/"
	sed -i '' -e "s|0.0.0.0:5556|localhost:$dp|" -e "s|/srv/dex/web|$LOG/dex/web|" "$LOG/dex/config.yaml"
	OIDC_CLIENT_SECRET=banda-dev-secret e2e_start dex dex serve "$LOG/dex/config.yaml"
	dex_pid=$PID
	wait $fakekube; wait $runner; wait $claude # not with &&, where set -e lets a failure pass
	# Its pods get this environment: nothing of who runs this. The tools without /usr/bin's shims, which look for them anew each time.
	e2e_start fakekube env -i PATH="$image/bin:$(xcode-select -p)/usr/bin:/usr/bin:/bin:/usr/sbin:/sbin" SHELL=/bin/bash USER=banda LOGNAME=banda PS1='\u@\h:\w\$ ' BASH_SILENCE_DEPRECATION_WARNING=1 \
		GIT_CONFIG_SYSTEM="$image/etc/gitconfig" "${fakekube_env[@]}" "$LOG/bin/fakekube"
	until_ok fakekube curl -sf "http://127.0.0.1:$kp/readyz"
	wait $postgres || exit 1
	pg -c "CREATE DATABASE $db OWNER banda_api TEMPLATE $E2E_SCHEMA"
}
# How this run's fakekube, and its reap after it, know what is theirs.
fakekube_env() { fakekube_env=("FAKEKUBE_IMAGE=${SANDBOX_IMAGE:-}" "FAKEKUBE_FILES=$1/image" "FAKEKUBE_DIR=$1/node" "FAKEKUBE_LOGS=$1/pods" "FAKEKUBE_LISTEN=127.0.0.1:${kp:-0}"); }

# discard <folder>: deletes it while nobody waits: a run leaves tens of thousands of files.
discard() { rm -rf "$1" >/dev/null 2>&1 & }

# clone <folder> <new folder>: a copy that shares its blocks where it can, on a Mac by one clonefileat(2): cp would clone
# file by file, which takes longer than starting Postgres.
clone() {
	if [ "$(uname)" = Darwin ]; then perl -e 'exit(syscall(462, -2, $ARGV[0], -2, $ARGV[1], 0) != 0)' "$1" "$2" || cp -R "$1" "$2"
	else cp -R --reflink=auto "$1" "$2"; fi
}

# fixtures: the folder of the fixture repos, made once per version of what makes them.
fixtures() {
	local dir
	dir=$CACHE/fixtures-$(cat deploy/e2e-fixtures deploy/e2e-pre-receive | shasum | cut -c1-12)
	once "$dir" deploy/e2e-fixtures
	echo "$dir"
}

# once <folder> <cmd...>: has cmd make the folder, whose name it gets, unless it is there. A run beside this one may too.
once() {
	local dir=$1; shift
	[ ! -d "$dir" ] || return 0
	mkdir -p "$(dirname "$dir")"
	rm -rf "$dir.$$"
	"$@" "$dir.$$" >&2 || { rm -rf "$dir.$$"; return 1; }
	mv -n "$dir.$$" "$dir" && rm -rf "$dir.$$" "$dir/${dir##*/}.$$"
	find "$CACHE" -mindepth 1 -maxdepth 1 -mtime +30 -exec rm -rf {} + # of earlier versions, or made again
}

# dex_web: the folder of Dex's pages, which only its image and its source have beside the program.
dex_web() {
	local v; v=$(chart_image dex); v=${v#*:}
	once "$CACHE/dex-web-$v" dex_pages "$v" && echo "$CACHE/dex-web-$v"
}
dex_pages() { mkdir "$2" && curl -fsSL "https://github.com/dexidp/dex/archive/refs/tags/$1.tar.gz" | tar -xzf - -C "$2" --strip-components 2 "dex-${1#v}/web"; }

# schema: the SQL of the API's schema, as its migrate has it (internal/store/store.go). Tests start from copies of a
# database that has it: applying the migrations takes ten times as long.
schema() {
	local f
	echo 'SET client_min_messages = warning; SET ROLE banda_api; CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());'
	for f in internal/store/migrations/*.sql; do cat "$f"; printf "\n;\n\nINSERT INTO schema_migrations (name) VALUES ('%s');\n\n" "${f##*/}"; done
}

# native_postgres <folder> <setting...>: a throwaway Postgres of the chart's version with the schema in banda_schema, once
# it answers: a clone of a database folder made once, which starts in a tenth of a second.
native_postgres() {
	local dir=$1 args=() s template
	shift
	template=$CACHE/postgres-$(postgres --version | tr -dc 0-9.)-$(schema | shasum | cut -c1-12)
	once "$template" pg_template
	clone "$template" "$dir"
	for s in "$@" unix_socket_directories="$dir" fsync=off synchronous_commit=off full_page_writes=off max_connections=300 autovacuum_naptime=1h; do args+=(-c "$s"); done
	[ "$(uname)" != Darwin ] || args+=(-c file_copy_method=clone) # the build for Linux can't
	group nohup postgres -D "$dir" "${args[@]}" >"$dir.log" 2>&1 </dev/null &
	[ -z "${E2E_PSQL:-}" ] || echo $! >>"$LOG/groups"
	for _ in $(seq 500); do
		[ "$(sed -n 8p "$dir/postmaster.pid" 2>/dev/null)" != "ready   " ] || return 0
		kill -0 $! 2>/dev/null || break
		sleep 0.01
	done
	cat "$dir.log"; return 1
}
pg_template() {
	initdb -D "$1" -U banda -A trust --no-sync --encoding=UTF8 --locale=C --locale-provider=icu --icu-locale=en-US &&
		printf "CREATE DATABASE banda;\nCREATE ROLE banda_api LOGIN;\nCREATE DATABASE banda_schema OWNER banda_api;\n" | postgres --single -D "$1" -c exit_on_error=on postgres >/dev/null &&
		schema | postgres --single -j -D "$1" -c exit_on_error=on banda_schema >/dev/null
}
# stop_postgres <folder>: at once; it takes its shared memory along, of which a Mac has 32 pieces.
stop_postgres() { [ ! -f "$1/postmaster.pid" ] || pg_ctl stop -s -D "$1" -m immediate 2>/dev/null || true; }

world_fake() {
	export SANDBOX_IMAGE E2E_HOST E2E_PG E2E_PSQL E2E_SCHEMA=banda_schema
	ports
	kubeconfig
	ns=banda-e2e
	local c=banda-e2e-$run arch vols files=$PWD/deploy/helm/banda/files/dex f
	mkdir -p "$LOG/bin" "$LOG/pods"
	SANDBOX_IMAGE=$(base fake 2>"$LOG/image.log") || { tail -30 "$LOG/image.log"; exit 1; }
	arch=$($C image inspect "$SANDBOX_IMAGE" | jq -r '.[0].Architecture')
	CGO_ENABLED=0 GOOS=linux GOARCH=$arch go build -buildvcs=false -o "$LOG/bin/" ./cmd/runner ./deploy/fakekube ./deploy/fake-claude
	container() { $C run -d --rm --label "banda.dev/e2e-run=$run" --name "$@" >/dev/null; }
	vols=(-v "$LOG/bin/runner:/usr/local/bin/runner:ro" -v "$LOG/bin/fake-claude:/usr/local/bin/claude:ro" -v "$LOG/bin/fakekube:/usr/local/bin/fakekube:ro")
	# Its limits leave the rest of the machine to others, however many workers run.
	container "$c" --init --privileged --user 0 --cpus 4 --memory 4g --memory-swap 4g --pids-limit 16384 "${vols[@]}" -v "$LOG/pods:/var/log/pods" \
		-p "127.0.0.1:$kp:6443" -p "127.0.0.1:$pgp:5432" -p "127.0.0.1:$dp:5556" -e "FAKEKUBE_IMAGE=$SANDBOX_IMAGE" --entrypoint fakekube "$SANDBOX_IMAGE"
	dex_config
	vols=(-v "$LOG/dex/config.yaml:/etc/dex/config.yaml:ro")
	for f in "$files"/*.html; do vols+=(-v "$f:/srv/dex/web/templates/${f##*/}:ro"); done
	for f in styles.css schibsted-grotesk.woff2; do vols+=(-v "$files/$f:/srv/dex/web/themes/banda/$f:ro"); done
	container "$c-dex" --network "container:$c" "${vols[@]}" -e OIDC_CLIENT_SECRET=banda-dev-secret "$(chart_image dex)" dex serve /etc/dex/config.yaml
	container_postgres "$c-postgres" --label "banda.dev/e2e-run=$run" --network "container:$c"
	PSQL=("$C" exec -i "$c-postgres" psql)
	pg -c "CREATE DATABASE $db OWNER banda_api TEMPLATE $E2E_SCHEMA"
	E2E_PG=postgres://banda:banda@localhost:$pgp E2E_PSQL="${PSQL[*]}" E2E_HOST=$(host_ip "$c")
	until curl -sf "http://127.0.0.1:$kp/readyz" >/dev/null && curl -sf "http://localhost:$dp/dex/healthz" >/dev/null; do
		$C logs "$c" >"$LOG/fakekube.log" 2>&1 || { cat "$LOG/fakekube.log"; exit 1; } # gone
		sleep 0.1
	done
}

# container_postgres <container> [<run args>]: the same in a container, in memory.
container_postgres() {
	$C run -d --rm --name "$@" --tmpfs /var/lib/postgresql -e POSTGRES_USER=banda -e POSTGRES_PASSWORD=banda \
		"docker.io/library/$(chart_image postgres)" -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c max_connections=300 >/dev/null
	# Over TCP: while it initializes it listens on its socket only.
	$C exec "$1" sh -c 'until pg_isready -qh 127.0.0.1; do sleep 0.05; done'
	local psql=("$C" exec -i "$1" psql -U banda -q -v ON_ERROR_STOP=1)
	"${psql[@]}" -c "CREATE ROLE banda_api LOGIN PASSWORD 'banda'" -c "CREATE DATABASE banda_schema OWNER banda_api"
	schema | "${psql[@]}" -1 -d banda_schema
}

world_kind() {
	cluster
	export SANDBOX_IMAGE=localhost/banda-sandbox:fake-$run E2E_HOST E2E_PG=postgres://banda:banda@localhost:5432 E2E_PSQL="${PSQL[*]}" E2E_SCHEMA=${db}_schema
	ports
	pgp=5432 ns=banda-e2e-$run-$$ # deleting a few hundred volumes takes minutes and nothing waits for it: hence the pid
	image "$SANDBOX_IMAGE" fake >"$LOG/image.log" 2>&1 & local image=$!
	e2e_start volumes deploy/dev.sh e2e-volumes
	# The APIs connect as banda_api, as the chart's does: owner of its databases, not a superuser.
	pg -c "DO \$\$ BEGIN CREATE ROLE banda_api LOGIN PASSWORD 'banda'; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END \$\$" \
		-c "DROP DATABASE IF EXISTS $db WITH (FORCE)" -c "DROP DATABASE IF EXISTS $E2E_SCHEMA" -c "CREATE DATABASE $E2E_SCHEMA OWNER banda_api"
	schema | pg -1 -d "$E2E_SCHEMA"
	pg -c "CREATE DATABASE $db OWNER banda_api TEMPLATE $E2E_SCHEMA"
	kc create ns "$ns" >/dev/null
	kc label ns "$ns" "banda.dev/e2e-run=$run" >/dev/null
	kc -n "$ns" apply -f - >/dev/null <<EOF
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: sandboxes-to-e2e-git}
spec:
  podSelector: {matchExpressions: [{key: banda.dev/sandbox, operator: Exists}]}
  policyTypes: [Egress]
  egress: [{to: [{podSelector: {matchLabels: {run: e2e-git}}}], ports: [{port: 9418}]}]
EOF
	# The chart's sandbox policies and Dex, which the OIDC API serves at /dex as it would in a cluster.
	helm template banda deploy/helm/banda -n "$ns" -f deploy/kustomize/kind/values.yaml --set api.enabled=false,postgres.enabled=false \
		--set dex.nodePort=null,publicUrl=http://localhost:$op | kc -n "$ns" apply -f - >/dev/null
	wait $image || { tail -30 "$LOG/image.log"; exit 1; }
	kc -n "$ns" rollout status deployment/dex --timeout=300s >/dev/null
	e2e_start dex kubectl --context "$KUBE_CONTEXT" -n "$ns" port-forward svc/dex "$dp:5556"
	until_ok dex curl -sf "http://localhost:$dp/dex/.well-known/openid-configuration"
	host_api "$ns" "$p"; host_api "$ns" "$op"
	E2E_HOST=$(host_ip)
}

e2e_down() {
	trap - EXIT; trap '' INT TERM HUP
	if [ -n "${E2E_KEEP:-}" ]; then
		[ -z "${playwright:-}" ] || stop "$playwright"
		touch "$LOG/kept"
		echo "kept until this checkout's next run: KUBECONFIG=${KUBECONFIG:-} kubectl --context $KUBE_CONTEXT -n ${ns:-}"
	else
		sweep "$run"
		[ "$world" != kind ] || [ -n "${CI:-}" ] || rest # CI exports the node's logs
	fi
	rm -f "$LOG/pid"
}

# sweep <run>: ends what a run started: its processes, its containers, and in kind, if that is up, its namespaces (also
# its tests' own, see startApi in web/e2e/fixtures.ts), databases and image. Its logs and programs stay.
sweep() {
	local dir=/tmp/banda-e2e-$1 ids world
	world=$(cat "$dir/world" 2>/dev/null) || true
	[ "$world" != native ] || stop_postgres "$dir/pg"
	# shellcheck disable=SC2046
	stop $(cat "$dir/groups" 2>/dev/null)
	if [ "$world" = native ]; then # its pods and Postgres end by themselves, unless what ends them was killed
		dir=$(cd "$dir" && pwd -P)
		fakekube_env "$dir"
		[ ! -x "$dir/bin/fakekube" ] || env -i "${fakekube_env[@]}" "$dir/bin/fakekube" reap
		mkdir -p "$dir/old/$$"
		mv "$dir/node" "$dir/pg" "$dir/image/opt" "$dir/image/etc" "$dir/dex" "$dir/groups" "$dir/old/$$/" 2>/dev/null || true
		rm -f "$dir/kept"
		discard "$dir/old"
		return # asking Podman would start its VM
	fi
	rm -f "$dir/groups" "$dir/kept"
	# Backwards by name: Dex and Postgres are on the network of the first, which goes last.
	ids=$($C ps -a --filter "label=banda.dev/e2e-run=$1" --format '{{.Names}}' | sort -r) || true
	# shellcheck disable=SC2086
	[ -z "$ids" ] || remove $ids
	(
		unset KUBECONFIG
		KUBE_CONTEXT=kind-banda PSQL=("${KIND_PSQL[@]}")
		awake && [ -n "$(kc get ns -l "banda.dev/e2e-run=$1" -o name)" ] || exit 0
		kc delete ns -l "banda.dev/e2e-run=$1" --wait=false >/dev/null
		pg -tAc "SELECT format('DROP DATABASE %I WITH (FORCE);', datname) FROM pg_database WHERE starts_with(datname, 'banda_e2e_$1')" | pg
		ctr images rm "localhost/banda-sandbox:fake-$1" >/dev/null 2>&1 </dev/null # by name: crictl drops an image's other names too
		prune_node
	) || true
}

# remove <containers>: at once. Podman's rm would wait for them to stop, and Docker's has no option for that.
remove() { $C kill "$@" >/dev/null 2>&1 || true; $C rm -f "$@" >/dev/null 2>&1 || true; }

# reap: sweeps the runs of any checkout that ended without doing so (killed, or the Mac went down), and this one's kept world.
reap() {
	local dir
	for dir in /tmp/banda-e2e-*; do
		[ -f "$dir/groups" ] || [ -f "$dir/pid" ] || continue
		[ ! -f "$dir/kept" ] || [ "$dir" = "/tmp/banda-e2e-$run" ] || continue
		! kill -0 "$(cat "$dir/pid" 2>/dev/null)" 2>/dev/null || continue
		sweep "${dir#/tmp/banda-e2e-}"
		rm -f "$dir/pid"
	done
}

# awake: whether the kind node runs. rest: stops it unless someone needs it: a dev server or API, another e2e-kind run.
# It holds 1.5 GB and a tenth of a CPU even idle, on a machine shared with other projects; cluster starts it again.
awake() { [ "$($C inspect -f '{{.State.Running}}' banda-control-plane 2>/dev/null)" = true ]; }
rest() {
	awake && ! listening 5173 >/dev/null && ! listening 8700-8999 >/dev/null || return 0
	[ "$(kc get ns -l banda.dev/e2e-run -o json | jq '[.items[] | select(.status.phase == "Active")] | length')" = 0 ] || return 0
	echo "stopping the kind node, which nothing uses: mise run up and e2e-kind start it again"
	kc wait --for=delete ns -l banda.dev/e2e-run --timeout=180s >/dev/null 2>&1 || true
	refill_volumes 0 || true
	$C stop banda-control-plane >/dev/null
}

down() {
	local port
	pkill -f '^bash deploy/dev.sh doze' || true
	for port in 8787 8788 5173; do free $port; done
	for _ in $(seq 50); do listening 8787 >/dev/null || listening 5173 >/dev/null || break; sleep 0.1; done
	rest
}

# doze: mise run down by itself, once for DEV_IDLE_HOURS (default 4, 0 is never) no thread changed and no sandbox runs.
# mise run up starts it: a stack someone forgot would otherwise keep the shared machine busy for days.
doze() {
	local h=${DEV_IDLE_HOURS:-4}
	while [ "$h" != 0 ] && sleep 600; do
		awake || exit 0
		[ $SECONDS -gt $((h * 3600)) ] || continue
		[ "$(pg -tAc "SELECT count(*) FROM threads WHERE updated_at > now() - interval '$h hours'")" = 0 ] || continue
		[ -z "$(kc -n banda get pods -l banda.dev/sandbox -o name)" ] || continue
		trap '' TERM # down ends dozes
		down
	done
}

# e2e_volumes: keeps 40 free volumes in the kind node while an e2e world runs, more than its workers take in 10 s.
# Otherwise a thread waits for local-path's helper pods, one to make each volume and one to delete it. The e2e worlds
# ask for volumes of 1Mi and nothing else does, so only they get these; without a free one a claim gets local-path's.
e2e_volumes() { while :; do refill_volumes || true; sleep 10; done; }
# refill_volumes [<n>]: up to n free ones, 40 by default, without those that were used.
refill_volumes() {
	local n=${1:-40} dir=/var/local/banda-e2e all used free i new=()
	all=$(kc get pv -l banda.dev/e2e-volume -o json)
	used=$(jq -r '[.items[] | select(.status.phase == "Released") | .metadata.name] | join(" ")' <<<"$all")
	free=$(jq '[.items[] | select(.status.phase | IN("Available", "Pending"))] | length' <<<"$all")
	for ((i = free; i < n; i++)); do new+=("e2e-$(date +%s)-$$-$i"); done
	$C exec banda-control-plane sh -c "mkdir -p $dir && cd $dir && rm -rf ./none $used && mkdir -pm 777 . ${new[*]-}"
	[ -z "$used" ] || kc delete pv --ignore-not-found --wait=false $used >/dev/null
	[ ${#new[@]} = 0 ] || printf '%s\n' "${new[@]}" | jq -nR --arg dir "$dir" '{apiVersion: "v1", kind: "List", items: [inputs | {
		apiVersion: "v1", kind: "PersistentVolume", metadata: {name: ., labels: {"banda.dev/e2e-volume": ""}},
		spec: {capacity: {storage: "1Mi"}, accessModes: ["ReadWriteOnce"], storageClassName: "standard",
			persistentVolumeReclaimPolicy: "Retain", hostPath: {path: "\($dir)/\(.)"}}}]}' | kc create -f - >/dev/null
}

# base <target>: builds a target of deploy/sandbox.Dockerfile that has no runner yet, base or fake (for the e2e tests),
# once per version of what goes into it, and prints its name. E2E_IMAGE is one built already (CI).
base() {
	[ -z "${E2E_IMAGE:-}" ] || { echo "$E2E_IMAGE"; return; }
	local name
	name=localhost/banda-sandbox:$1-$(cat deploy/sandbox.Dockerfile deploy/e2e-* | shasum | cut -c1-12)
	if ! $C image inspect "$name" >/dev/null 2>&1; then
		$C build -f deploy/sandbox.Dockerfile --target "$1" --label "banda.dev/base=$1" -t "$name" . >&2
		$C image prune -af --filter label=banda.dev/base --filter until=336h >&2 || true # versions from two weeks ago
	fi
	echo "$name"
}

# image <name> <target>: the base with this checkout's runner, and for fake its fake-claude, as a layer on top, in the kind node.
image() {
	local base files
	base=$(base "$2")
	$C exec banda-control-plane crictl inspecti -q "$base" >/dev/null 2>&1 || load "$base"
	files=$(mktemp -d); mkdir -p "$files/usr/local/bin"
	CGO_ENABLED=0 GOOS=linux go build -o "$files/usr/local/bin/runner" ./cmd/runner
	[ "$2" != fake ] || CGO_ENABLED=0 GOOS=linux go build -o "$files/usr/local/bin/claude" ./deploy/fake-claude
	overlay "$1" "$base" "$files"
	rm -rf "${files:?}"
	prune_node
}

# prune_node: drops the images in the kind node that lost their name to a newer one.
prune_node() {
	$C exec banda-control-plane crictl images -o json | jq -r '.images[] | select((.repoTags // []) | length == 0) | .id' |
		xargs $C exec banda-control-plane crictl rmi >/dev/null 2>&1 || true
}

# load <image>: from this machine into the kind node.
load() { $C save "$1" | ctr images import - >/dev/null; }
ctr() { $C exec -i banda-control-plane ctr -n k8s.io "$@"; }

# overlay <image> <base> <dir>: makes <image> in the kind node out of <base>, which it has, and one more layer with
# <dir>'s usr/: seconds, where building and loading an image of 900 MB takes minutes on a busy machine.
overlay() {
	local d t=application/vnd.docker.image.rootfs.diff.tar base config owner layer manifest
	d=$(mktemp -d); mkdir -p "$d/blobs/sha256"
	# blob <media type>: keeps stdin as a blob and prints its descriptor.
	blob() {
		cat >"$d/blob"
		local h; h=$(shasum -a 256 <"$d/blob" | cut -c1-64)
		jq -nc --arg t "$1" --arg h "sha256:$h" --argjson s "$(wc -c <"$d/blob")" '{mediaType: $t, digest: $h, size: $s}'
		mv "$d/blob" "$d/blobs/sha256/$h"
	}
	base=$(ctr content get "$(ctr images ls "name==$2" | grep -oE 'sha256:[0-9a-f]{64}' | head -1)")
	# Docker may save an index, with the image next to what it says about its build.
	config=$(jq -r '[.manifests[]? | select(.platform.os == "linux") | .digest][0] // empty' <<<"$base")
	[ -z "$config" ] || base=$(ctr content get "$config")
	owner=--uid=0\ --gid=0 # macOS's tar
	! tar --version | grep -q GNU || owner=--owner=0\ --group=0
	# shellcheck disable=SC2086
	layer=$(COPYFILE_DISABLE=1 tar $owner -C "$3" -cf - usr | blob $t)
	config=$(ctr content get "$(jq -r .config.digest <<<"$base")" |
		jq -c --argjson l "$layer" '.rootfs.diff_ids += [$l.digest] | .history += [{created_by: "overlay"}]' | blob "$(jq -r .config.mediaType <<<"$base")")
	manifest=$(jq -c --argjson c "$config" --argjson l "$layer" '.config = $c | .layers += [$l]' <<<"$base" | blob "$(jq -r .mediaType <<<"$base")")
	jq -nc --arg i "$1" --argjson m "$manifest" '{schemaVersion: 2, manifests: [$m + {annotations: {"io.containerd.image.name": $i}}]}' >"$d/index.json"
	echo '{"imageLayoutVersion":"1.0.0"}' >"$d/oci-layout"
	COPYFILE_DISABLE=1 tar -C "$d" -cf - oci-layout index.json blobs | ctr images import -
	rm -rf "$d"
}
KIND_PSQL=(kubectl --context kind-banda -n banda exec -i postgres-0 -- psql)
PSQL=("${KIND_PSQL[@]}")
pg() { "${PSQL[@]}" -U banda -q -v ON_ERROR_STOP=1 "$@"; }

# Dev only: every UI check leaves sandboxes behind. Deletes the thread sandboxes (their
# volumes go with them) older than CLEAN_HOURS whose thread wasn't touched in that time or is gone.
clean() {
	local h=${CLEAN_HOURS:-24} keep
	keep=$(kc -n banda exec postgres-0 -- psql -U banda -tAc "select 't-' || id from threads where updated_at > now() - interval '$h hours' or repo_url = ''")
	kc -n banda get sandboxes -l banda.dev/thread -o json |
		jq -r --argjson h "$h" '.items[] | select(.metadata.creationTimestamp | fromdate < now - $h * 3600) | .metadata.name' |
		while read -r name; do
			grep -qxF "$name" <<<"$keep" || kc -n banda delete sandbox "$name" --wait=false
		done
}

# go_test: Go's unit tests. Those of the store and the threads need a Postgres: TEST_DATABASE_URL, or one of their own.
go_test() {
	if [ -z "${TEST_DATABASE_URL:-}" ] && native_test; then
		local dir
		dir=$(mktemp -d)
		# shellcheck disable=SC2064
		trap "stop_postgres '$dir/pg'; discard '$dir'" EXIT
		native_postgres "$dir/pg" listen_addresses=
		export TEST_DATABASE_URL="postgres://banda@localhost/banda?host=$dir/pg"
	elif [ -z "${TEST_DATABASE_URL:-}" ]; then
		machine
		local port
		port=$(node web/e2e/ports.ts)
		# shellcheck disable=SC2064
		trap "remove banda-test-$$" EXIT
		container_postgres "banda-test-$$" -p "127.0.0.1:$port:5432"
		export TEST_DATABASE_URL=postgres://banda:banda@localhost:$port/banda
	fi
	# On a Mac git without /usr/bin's shim, which takes as long again to find it, each time.
	[ "$(uname)" != Darwin ] || PATH="$(xcode-select -p)/usr/bin:$PATH"
	go test ./... "$@"
}

case ${1:-} in
up) machine; cluster; servers ;;
e2e) shift; if native_e2e; then e2e native "$@"; else machine; e2e fake "$@"; fi ;;
e2e-kind) shift; machine; e2e kind "$@" ;;
test) shift; go_test "$@" ;;
doze) doze ;; # started by up
e2e-volumes) e2e_volumes ;; # started by e2e-kind
clean) clean ;;
host-api) shift; host_api "$@" ;; # the e2e harness, for an API of a test's own
policies) shift; policies "$1" ;; # the e2e harness, for a namespace of a test's own
chart) shift; chart "$@" ;; # mise run deploy
cluster) machine; setup ;;
image) machine; image "$DEV_IMAGE" base ;;
base) machine; base "$2" ;; # mise run contract
machine) machine ;; # mise run deploy
load) load "$2" ;; # mise run deploy
down) down ;;
*) echo "usage: $0 up|e2e|e2e-kind|test|clean|down|cluster|image" >&2; exit 2 ;;
esac
