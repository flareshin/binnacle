#!/bin/bash
set -euo pipefail

readonly KEEL_REPO_URL="https://github.com/flareshin/keel"
readonly KEEL_DIR="$HOME/git/keel"
readonly KEEL_SETTINGS="${KEEL_DATA_DIR:-$HOME/.claude}/settings.json"
readonly MARKETPLACES="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins/known_marketplaces.json"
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
plugin_enabled() { [ -f "$KEEL_SETTINGS" ] && jq -e '.enabledPlugins["keel@keel"] == true' "$KEEL_SETTINGS" >/dev/null 2>&1; }
links_current() { [ -x "$KEEL_DIR/bin/link" ] && "$KEEL_DIR/bin/link" --check >/dev/null 2>&1; }
never_done() { return 1; }

require() {
  local missing=0
  for tool in git claude node jq; do
    if ! command -v "$tool" >/dev/null 2>&1; then
      say "missing requirement: $tool"
      missing=1
    fi
  done
  if command -v node >/dev/null 2>&1; then
    local major
    major=$(node -p 'process.versions.node.split(".")[0]')
    if [ "$major" -lt "$MIN_NODE_MAJOR" ]; then
      say "missing requirement: node $MIN_NODE_MAJOR or newer (found $(node --version))"
      missing=1
    fi
  fi
  if [ "$missing" -ne 0 ]; then
    if $dry_run; then
      say "a real run would stop here"
    else
      say "Install the missing requirements, then run this again."
      exit 1
    fi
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
require
trap 'report_stop $?' EXIT

run_step "clone keel" keel_cloned git clone "$KEEL_REPO_URL" "$KEEL_DIR"
run_step "add the keel marketplace" marketplace_added claude plugin marketplace add "$KEEL_DIR"
run_step "install the keel plugin" plugin_enabled claude plugin install keel@keel
run_step "link dry run" links_current "$KEEL_DIR/bin/link" --plugin
run_step "link" links_current "$KEEL_DIR/bin/link" --write --plugin
run_step "check the links" never_done "$KEEL_DIR/bin/link" --check

say ""
say "Done. Add ~/.claude/bin to your PATH, start a new Claude Code session, then press Check again in binnacle."
