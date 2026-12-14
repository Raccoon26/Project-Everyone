#!/usr/bin/env bash
set -euo pipefail

# Use one private, authenticated PulseAudio socket for the local browser suite.
pulse_root=${PROJECT_EVERYONE_PULSE_ROOT:-}
runtime_base=${PROJECT_EVERYONE_PULSE_RUNTIME_BASE:-${TMPDIR:-/tmp}}
runtime=$(mktemp -d "$runtime_base/project-everyone-pulse.XXXXXXXX")
pulse_pid=
cleanup() {
  if [[ -n "$pulse_pid" ]]; then
    kill "$pulse_pid" 2>/dev/null || true
    wait "$pulse_pid" 2>/dev/null || true
  fi
  rm -rf -- "$runtime"
}
trap cleanup EXIT
export PULSE_RUNTIME_PATH="$runtime"
export PULSE_COOKIE="$runtime/cookie"
export PULSE_SERVER="unix:$runtime/native"
(umask 077; head -c 256 /dev/urandom > "$PULSE_COOKIE")

daemon=(pulseaudio)
client=(pactl)
if [[ -n "$pulse_root" ]]; then
  multiarch="$(uname -m)-linux-gnu"
  modules=("$pulse_root"/usr/lib/pulse-*/modules)
  export LD_LIBRARY_PATH="${modules[0]}:$pulse_root/usr/lib/$multiarch/pulseaudio:$pulse_root/usr/lib/$multiarch${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  daemon=("$pulse_root/usr/bin/pulseaudio" --dl-search-path="${modules[0]}")
  client=("$pulse_root/usr/bin/pactl")
fi
"${daemon[@]}" --daemonize=no --use-pid-file=no --exit-idle-time=-1 \
  --log-target="file:$runtime/daemon.log" -n \
  --load="module-native-protocol-unix socket=$runtime/native auth-cookie=$PULSE_COOKIE" \
  --load="module-null-sink sink_name=project_everyone_test" &
pulse_pid=$!
for ((attempt=0; attempt<50; attempt++)); do
  if "${client[@]}" info >/dev/null 2>&1; then
    "$@"
    exit
  fi
  if ! kill -0 "$pulse_pid" 2>/dev/null; then break; fi
  sleep .1
done
if [[ -f "$runtime/daemon.log" ]]; then tail -25 "$runtime/daemon.log" >&2; fi
echo "Local test PulseAudio backend failed to start" >&2
exit 1
