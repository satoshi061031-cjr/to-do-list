#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/../.."
build_dir=$(mktemp -d "${TMPDIR:-/tmp}/dayfly-face-test.XXXXXX")
trap 'rm -rf "$build_dir"' EXIT

xcrun swiftc -module-cache-path "$build_dir/modules" \
  watchOS/Shared/Spending.swift \
  watchOS/SpendingWidget/SpendingTimeline.swift \
  watchOS/Tests/SpendingTimelineChecks.swift \
  -o "$build_dir/checks"
"$build_dir/checks"
