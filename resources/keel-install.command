#!/bin/bash
set -euo pipefail

case "${BASH_SOURCE[0]}" in
  */*) source "${BASH_SOURCE[0]%/*}/keel-setup-lib.sh" ;;
  *) source ./keel-setup-lib.sh ;;
esac
read_arguments keel-install.command "$@"

keel_cloned() { [ -e "$KEEL_DIR/.git" ]; }
marketplace_added() { [ -f "$MARKETPLACES" ] && jq -e 'has("keel")' "$MARKETPLACES" >/dev/null 2>&1; }
plugin_enabled() { [ -f "$CLAUDE_SETTINGS" ] && jq -e '.enabledPlugins["keel@keel"] == true' "$CLAUDE_SETTINGS" >/dev/null 2>&1; }

say "binnacle: installing keel as its README Install section does"
if $dry_run; then say "dry run: only read-only checks run"; fi
require_tools git claude node jq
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
