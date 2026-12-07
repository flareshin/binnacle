#!/bin/bash
set -euo pipefail

case "${BASH_SOURCE[0]}" in
  */*) source "${BASH_SOURCE[0]%/*}/keel-setup-lib.sh" ;;
  *) source ./keel-setup-lib.sh ;;
esac
read_arguments keel-update.command "$@"

readonly PULL_STEP="pull keel"

require_installed_keel() {
  if [ ! -x "$KEEL_DIR/bin/keel" ]; then
    problem "keel is not installed at $KEEL_DIR. Use Install keel in binnacle first."
  fi
  if [ ! -f "$LINK_STATE" ]; then
    problem "keel has never been linked ($LINK_STATE is absent). Use Install keel in binnacle first."
  fi
}

report_update_stop() {
  local status=$1
  report_stop "$status"
  [ "$status" -eq 0 ] && return 0
  [ "$current_step" = "$PULL_STEP" ] || return 0
  say "If keel answered that it has no update command, the checkout predates it: run"
  say "  git -C $KEEL_DIR pull --ff-only"
  say "once from this terminal, then run this again."
}

say "binnacle: updating keel as its docs/install.md does"
if $dry_run; then say "dry run: only read-only checks run"; fi
require_tools git node jq
require_installed_keel
require_keel_checkout
require_plugin_mode
stop_on_problems
trap 'report_update_stop $?' EXIT

run_step "$PULL_STEP" never_done "$KEEL_DIR/bin/keel" update
run_step "link dry run" links_current "$KEEL_DIR/bin/link" --plugin
run_step "link" links_current "$KEEL_DIR/bin/link" --write --plugin
run_step "check the links" never_done "$KEEL_DIR/bin/link" --check

say ""
say "Done. Sessions already running keep the keel they started with: start new sessions, then press Check again in binnacle."
