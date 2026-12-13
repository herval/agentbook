#!/bin/sh
# make linux: CI's steps (.github/workflows/ci.yml) in a Linux container with systemd running, as on GitHub's runner,
# from this checkout as it is (changes not committed included): make test as a user with sudo, then the seats tests
# as root. Unlike CI, a step that fails doesn't stop the ones after it (one did, and hid the seats tests' failures).
#   test/linux/run.sh [test] [seats] [seat-helper]   the steps to run, all three when none is named
# It needs docker. On a Mac: brew install colima docker, then colima start (once per boot).
set -u
cd "$(dirname "$0")/../.." || exit 1
command -v docker >/dev/null 2>&1 || { echo "make linux needs docker: brew install colima docker, then colima start"; exit 1; }
docker info >/dev/null 2>&1 || { echo "docker isn't running: colima start"; exit 1; }

IMAGE=agentbook-linux-test
NAME="agentbook-linux-test-$$"
echo "== building $IMAGE"
built="$(mktemp)"
if ! docker build --file test/linux/Dockerfile --tag "$IMAGE" . >"$built" 2>&1; then
  tail -40 "$built"
  rm -f "$built"
  exit 1
fi
rm -f "$built"
# systemd as its first process: privileged, with the machine's cgroups, as it needs to run in a container.
docker run --detach --name "$NAME" --privileged --cgroupns=host --volume /sys/fs/cgroup:/sys/fs/cgroup:rw --tmpfs /run --tmpfs /run/lock "$IMAGE" >/dev/null || exit 1
trap 'docker rm --force "$NAME" >/dev/null 2>&1' EXIT INT TERM
up=""
for _ in $(seq 1 60); do
  up="$(docker exec "$NAME" systemctl is-system-running 2>/dev/null)"
  case "$up" in running|degraded) break ;; esac
  sleep 1
done
case "$up" in running|degraded) ;; *) echo "systemd didn't start in the container ($up)"; exit 1 ;; esac

# As the runner runs them: the checkout, its user, and sudo for the steps that need root.
as_runner() { docker exec --user runner --workdir /home/runner/agentbook --env AGENTBOOK_TEST_JOBS="${AGENTBOOK_TEST_JOBS:-4}" "$NAME" "$@"; }
failed=""
step() {
  name="$1"
  shift
  echo "== $name"
  as_runner "$@" || failed="$failed $name"
}
[ $# -gt 0 ] || set -- test seats seat-helper
for s in "$@"; do
  case "$s" in
    test) step "make test" make test ;;
    seats) step "Seats, as root" sh -c 'sudo "$(command -v node)" test/seats.ts' ;;
    seat-helper) step "Seats helper, as root" sh -c 'sudo "$(command -v node)" test/seat-helper.ts' ;;
    *) echo "No step $s: test, seats or seat-helper."; failed="$failed $s" ;;
  esac
done
if [ -n "$failed" ]; then
  echo "== failed:$failed"
  exit 1
fi
echo "== all passed"
