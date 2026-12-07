#!/bin/bash
set -euo pipefail

readonly KEEL_REPO_URL="https://github.com/flareshin/keel"
readonly KEEL_DIR="$HOME/git/keel"
readonly CLAUDE_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
readonly CLAUDE_SETTINGS="$CLAUDE_DIR/settings.json"
readonly MARKETPLACES="$CLAUDE_DIR/plugins/known_marketplaces.json"
readonly LINK_STATE="${KEEL_DATA_DIR:-$HOME/.claude}/state/keel/link-state.json"
readonly MIN_NODE_MAJOR=24

dry_run=false
case "${1:-}" in
  "") ;;
  --dry-run) dry_run=true ;;
  *) echo "usage: keel-install.command [--dry-run]" >&2; exit 2 ;;
esac

say() { printf '%s\n' "$*"; }

show_command() {
  printf '+'
  printf ' %q' "$@"
  printf '\n'
}

run_step() {
  local name=$1 done_check=$2
  shift 2
  if "$done_check"; then
    say "skip: $name (already done)"
    return 0
  fi
  if $dry_run; then
    printf 'would run: '
    show_command "$@"
    return 0
  fi
  show_command "$@"
  "$@"
}

keel_cloned() { [ -e "$KEEL_DIR/.git" ]; }
marketplace_added() { [ -f "$MARKETPLACES" ] && jq -e 'has("keel")' "$MARKETPLACES" >/dev/null 2>&1; }
plugin_enabled() { [ -f "$CLAUDE_SETTINGS" ] && jq -e '.enabledPlugins["keel@keel"] == true' "$CLAUDE_SETTINGS" >/dev/null 2>&1; }
links_current() { [ -x "$KEEL_DIR/bin/link" ] && "$KEEL_DIR/bin/link" --check >/dev/null 2>&1; }
never_done() { return 1; }

problems=0
problem() {
  say "cannot continue: $*"
  problems=1
}

require_tools() {
  for tool in git claude node jq; do
    if ! command -v "$tool" >/dev/null 2>&1; then
      problem "missing requirement: $tool"
    fi
  done
  if command -v node >/dev/null 2>&1; then
    local major
    major=$(node -p 'process.versions.node.split(".")[0]')
    if [ "$major" -lt "$MIN_NODE_MAJOR" ]; then
      problem "missing requirement: node $MIN_NODE_MAJOR or newer (found $(node --version))"
    fi
  fi
}

require_keel_checkout() {
  [ -e "$KEEL_DIR" ] || return 0
  command -v git >/dev/null 2>&1 || return 0
  if [ ! -e "$KEEL_DIR/.git" ]; then
    problem "$KEEL_DIR exists but is not a git checkout. Move it aside; binnacle clones keel only into an empty place."
    return 0
  fi
  local origin
  origin=$(git -C "$KEEL_DIR" remote get-url origin 2>/dev/null) || origin=""
  case "$origin" in
    https://github.com/flareshin/keel | https://github.com/flareshin/keel.git | \
      git@github.com:flareshin/keel | git@github.com:flareshin/keel.git | \
      ssh://git@github.com/flareshin/keel | ssh://git@github.com/flareshin/keel.git) ;;
    *)
      problem "$KEEL_DIR: origin is ${origin:-(none)}, not $KEEL_REPO_URL. binnacle installs only from that repository."
      return 0
      ;;
  esac
  local changes
  if ! changes=$(git -C "$KEEL_DIR" status --porcelain 2>/dev/null); then
    problem "git status failed in $KEEL_DIR."
  elif [ -n "$changes" ]; then
    problem "$KEEL_DIR has uncommitted changes. keel is read from that checkout in place, so it must be clean; commit, stash or move them yourself."
  fi
}

require_plugin_mode() {
  [ -f "$LINK_STATE" ] || return 0
  command -v jq >/dev/null 2>&1 || return 0
  local mode
  mode=$(jq -r 'if type == "object" then (.mode // "full") else "unreadable" end' "$LINK_STATE" 2>/dev/null) || mode="unreadable"
  [ "$mode" = plugin ] && return 0
  problem "keel is linked in $mode mode (recorded in $LINK_STATE), not plugin mode. binnacle does not convert an existing install."
  say "  To move to the plugin yourself, from your own terminal: follow the Install section of ~/git/keel/README.md"
  say "  and ~/git/keel/docs/install.md (\"--plugin and --full pick the mode and are recorded\")."
}

stop_on_problems() {
  [ "$problems" -eq 0 ] && return 0
  if $dry_run; then
    say "a real run would stop here"
  else
    say "Nothing was run. Fix the above, then run this again."
    exit 1
  fi
}

report_stop() {
  local status=$1
  [ "$status" -eq 0 ] && return 0
  say ""
  say "Stopped: the command above failed (exit $status). Nothing after it ran."
  say "If bin/link refused, read its message above; binnacle never passes --adopt or --force."
}

say "binnacle: installing keel as its README Install section does"
if $dry_run; then say "dry run: only read-only checks run"; fi
require_tools
require_keel_checkout
require_plugin_mode
stop_on_problems
trap 'report_stop $?' EXIT

run_step "clone keel" keel_cloned git clone "$KEEL_REPO_URL" "$KEEL_DIR"
run_step "add the keel marketplace" marketplace_added claude plugin marketplace add "$KEEL_DIR"
run_step "install the keel plugin" plugin_enabled claude plugin install keel@keel
run_step "link dry run" links_current "$KEEL_DIR/bin/link" --plugin
run_step "link" links_current "$KEEL_DIR/bin/link" --write --plugin
run_step "check the links" never_done "$KEEL_DIR/bin/link" --check

say ""
say "Done. Add ~/.claude/bin to your PATH, start a new Claude Code session, then press Check again in binnacle."
