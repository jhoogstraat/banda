#!/usr/bin/env bash
# deploy/check-shared-storage.sh <StorageClass>: whether its volumes can hold people's Claude logins
# for environments on several nodes (the chart's sandboxes.claudeVolumeStorageClass). Takes a minute.
#
# Claude Code refreshes a login under a lock in its config folder, and a refresh token works once:
# two environments that refresh with the same one log the person out everywhere. This runs that
# protocol (docs/research/claude-login.md: a mkdir lock, a re-read, a rename; no real login) from
# 2 pods on 2 nodes, 4 processes each, on one ReadWriteMany volume, as the user environments run as.
# Claude Code takes over a lock that looks untouched for 60 s. A node that caches what it saw (NFS
# with its default mount options) can take a lock in use for one: that fails here from 30 s on.
#
#   NAMESPACE  where to make the two pods and the volume, deleted afterwards (default: default)
#   IMAGE      an image with python3 (default python:3-alpine; the sandbox image has it too)
#   kubectl's current context is the cluster.
set -euo pipefail
[ $# = 1 ] || { sed -n '2,/^set/p' "$0" | sed '$d; s/^# \{0,1\}//'; exit 2; }
class=$1 name=banda-storage-check-$RANDOM
k() { kubectl -n "${NAMESPACE:-default}" "$@"; }
trap 'k delete pod,pvc -l app=$name --wait=false >/dev/null 2>&1' EXIT
pod() { cat <<EOF
---
apiVersion: v1
kind: Pod
metadata: {name: $name-$1, labels: {app: $name}}
spec:
  securityContext: {runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000}
  terminationGracePeriodSeconds: 0
  automountServiceAccountToken: false
  affinity: {podAntiAffinity: {requiredDuringSchedulingIgnoredDuringExecution: [{topologyKey: kubernetes.io/hostname, labelSelector: {matchLabels: {app: $name}}}]}}
  containers:
    - {name: check, image: "${IMAGE:-python:3-alpine}", imagePullPolicy: IfNotPresent, command: [sleep, "600"], volumeMounts: [{name: shared, mountPath: /shared}]}
  volumes: [{name: shared, persistentVolumeClaim: {claimName: $name}}]
EOF
}
{ cat <<EOF
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: $name, labels: {app: $name}}
spec: {storageClassName: $class, accessModes: [ReadWriteMany], resources: {requests: {storage: 1Gi}}}
EOF
pod a; pod b; } | k apply -f - >/dev/null
k wait --for=condition=Ready pod -l "app=$name" --timeout=180s >/dev/null || {
	k get events --field-selector type=Warning -o custom-columns=ON:.involvedObject.name,WHY:.message | grep "$name" >&2 || true
	echo "FAILED: no ReadWriteMany volume of class $class on two nodes" >&2; exit 1; }
k get pod -l "app=$name" -o custom-columns=POD:.metadata.name,NODE:.spec.nodeName --no-headers

read -r -d '' check <<'EOF' || true
import json, os, random, signal, sys, time
from multiprocessing import get_context
signal.alarm(75) # a volume that hangs fails the check instead of holding it up
me, seconds, stale = sys.argv[1], 40, 60
os.chdir('/shared')
creds, lock = 'credentials.json', 'refresh.lock'

def read():
    with open(creds) as f: return json.load(f)['token']

def write(path, value, tmp):
    with open(tmp, 'w') as f:
        json.dump(value, f); f.flush(); os.fsync(f.fileno())
    os.chmod(tmp, 0o600)
    os.rename(tmp, path)

def refresh(n):
    used, bad, oldest, seen, token = [], [], 0, None, None
    end = time.time() + seconds
    while time.time() < end:
        try: # as the CLI does: read the login again once its modification time changed
            s = os.stat(creds)
            if (s.st_mtime_ns, s.st_ino) != seen: seen, token = (s.st_mtime_ns, s.st_ino), read()
        except Exception as e: bad.append(repr(e)); time.sleep(.05); continue
        try: os.mkdir(lock)
        except FileExistsError:
            try:
                age = time.time() - os.stat(lock).st_mtime
                oldest = max(oldest, age)
                if age > stale: os.rmdir(lock)
            except OSError: pass
            time.sleep(random.uniform(.005, .05)); continue
        try:
            now = read()
            if now == token: # nobody refreshed since: this uses the token up
                used.append(token); time.sleep(.005)
                write(creds, {'token': token + 1}, f'.tmp-{me}-{n}')
            else: token = now
        except Exception as e: bad.append(repr(e))
        try: os.rmdir(lock)
        except OSError as e: bad.append('unlock: ' + repr(e))
        time.sleep(random.uniform(0, .03))
    return used, bad, oldest

def wait(path, n, end): # until path says n, looking only at its modification time
    seen = None
    while time.time() < end:
        try:
            s = os.stat(path)
            if (s.st_mtime_ns, s.st_ino) != seen:
                seen = s.st_mtime_ns, s.st_ino
                with open(path) as f:
                    if json.load(f) >= n: return True
        except (OSError, ValueError): pass
        time.sleep(.05)

if me == 'login': # before either node looks
    write(creds, {'token': 0}, '.tmp'); write('a', 0, '.tmp'); write('b', 0, '.tmp'); sys.exit()
with get_context('fork').Pool(4) as p: runs = p.map(refresh, range(4))
trips, mine, theirs = [], me, 'b' if me == 'a' else 'a'
end = time.time() + 15
for n in range(1, 7): # the first also waits for the other node to get here
    t = time.time()
    if me == 'a': write('a', n, '.tmp-a')
    if not wait(theirs, n, end): break
    if me == 'b': write('b', n, '.tmp-b')
    trips.append(time.time() - t)
print(json.dumps({'used': [t for r in runs for t in r[0]], 'bad': [b for r in runs for b in r[1]], 'oldest': max(r[2] for r in runs),
    'mode': oct(os.stat(creds).st_mode & 0o777), 'token': read(), 'trips': trips[1:]}))
EOF
out=$(mktemp -d)
trap 'rm -rf "$out"; k delete pod,pvc -l app=$name --wait=false >/dev/null 2>&1' EXIT
k exec -i "$name-a" -- python3 - login <<<"$check"
k exec -i "$name-a" -- python3 - a <<<"$check" >"$out/a" & a=$!
k exec -i "$name-b" -- python3 - b <<<"$check" >"$out/b" & b=$!
wait $a && wait $b || { echo "FAILED: the check did not finish on the volume" >&2; exit 1; }
jq -rs '
	(map(.used[]) | sort) as $used | (map(.bad[])) as $bad | (map(.oldest) | max | ceil) as $oldest | (map(.token) | max) as $token |
	[ (if ($used | length) != ($used | unique | length) then "a refresh token was used twice: this logs people out" else empty end),
	  (if ($used | unique | length) != $token then "refreshed tokens were lost" else empty end),
	  (if $oldest >= 30 then "a lock was there, untouched, for \($oldest) s although each is held for milliseconds" else empty end),
	  (if .[0].mode != "0o600" then "a login file can not be kept private (its mode is \(.[0].mode))" else empty end),
	  (if ($bad | length) * 100 > ($used | length) then "\($bad | length) errors, the first: \($bad[0])" else empty end),
	  (if (.[0].used | length) == 0 or (.[1].used | length) == 0 then "one of the nodes never got the lock" else empty end) ] as $failed |
	"\($used | length) refreshes, \(.[0].used | length) on one node and \(.[1].used | length) on the other",
	"a lock looked untouched for up to \($oldest) s, with \($bad | length) errors in between",
	"a change on one node and the answer from the other took \(if (.[0].trips | length) < 5 then "more than 5" else "up to \(.[0].trips | max * 10 | ceil / 10)" end) s",
	(if $failed == [] then "OK" else "FAILED: " + ($failed | join("; ")) end)' "$out/a" "$out/b" | tee "$out/result"
grep -q '^OK$' "$out/result"
