#!/usr/bin/env bash
set -euo pipefail

base="${1%/}"
channel="$2"
case "$channel" in
  stable|staging)
    client_dist=apps/tavern-client/dist
    ;;
  compatibility)
    client_dist=apps/tavern-client/dist/compatibility
    ;;
  *)
    echo "Unsupported client channel: $channel" >&2
    exit 1
    ;;
esac
checker_dist=packages/content/dist
probe="$(mktemp -d)"
trap 'rm -r -- "$probe"' EXIT

retry_check() {
  local max_attempts=6
  local delay_seconds=5
  local attempt
  for ((attempt = 1; attempt <= max_attempts; attempt++)); do
    if "$@"; then
      return 0
    fi
    if ((attempt == max_attempts)); then
      return 1
    fi
    sleep "$delay_seconds"
  done
}

check_health() {
  curl -fsS --max-time 20 "$base/api/v1/health" -o "$probe/health.json" &&
    jq -e '.ok and .bindings.db and .bindings.r2 and .bindings.assets' "$probe/health.json" >/dev/null
}

check_home() {
  curl -fsS --max-time 20 "$base/api/v1/home?sort=updated" -o "$probe/home.json" &&
    jq -es '
      if length != 1 then error("Expected one home response") else .[0] end |
      if .site.ok != true or (.site.data | has("siteContent") | not) then error("Invalid home.site")
      elif .discovery.ok != true or (.discovery.data.items | type != "array") then error("Invalid home.discovery")
      elif .projects.ok != true or (.projects.data.items | type != "array") then error("Invalid home.projects")
      else true end
    ' "$probe/home.json" >/dev/null
}

check_index() {
  curl -fsS --max-time 20 "$base/" -o "$probe/index.html" &&
    cmp "$probe/index.html" apps/worker/web/dist/index.html
}

check_client_bundle() {
  curl -fsS --max-time 20 "$base/client/$channel/index.js" -o "$probe/client.js" &&
    cmp "$probe/client.js" "$client_dist/index.js"
}

check_client_version() {
  curl -fsS --max-time 20 "$base/api/v1/client/version?channel=$channel" -o "$probe/client-version.json" &&
    jq -e --arg channel "$channel" --slurpfile build "$client_dist/manifest.json" \
      '.channel == $channel and .revision == $build[0].revision and .version == $build[0].version and .buildToken == null and .buildTokenHash == null' \
      "$probe/client-version.json" >/dev/null
}

check_agent_submission_manifest() {
  curl -fsS --max-time 20 "$base/api/v1/agent/submission/manifest" -o "$probe/agent-manifest.json" &&
    jq -e --slurpfile checker "$checker_dist/manifest.json" '
      .files.checker.revision == $checker[0].revision and
      .files.checker.sha256 == $checker[0].files["browser-checker.js"] and
      (.files.checker.url | type == "string" and length > 0) and
      (.files.skill.url | type == "string" and length > 0)
    ' "$probe/agent-manifest.json" >/dev/null &&
    checker_url="$(jq -er '.files.checker.url' "$probe/agent-manifest.json")" &&
    skill_url="$(jq -er '.files.skill.url' "$probe/agent-manifest.json")" &&
    curl -fsS --max-time 20 "$checker_url" -o "$probe/browser-checker.js" &&
    cmp "$probe/browser-checker.js" "$checker_dist/browser-checker.js" &&
    curl -fsS --max-time 20 "$skill_url" -o "$probe/skill.md" &&
    test -s "$probe/skill.md"
}

check_robots() {
  curl -fsS --max-time 20 "$base/robots.txt" -o "$probe/robots.txt" &&
    grep -Fq "Allow: /api/v1/agent/submission/" "$probe/robots.txt" &&
    grep -Fq "Allow: /client/checker/v/" "$probe/robots.txt"
}

retry_check check_health
retry_check check_home
curl -fsS --max-time 20 "$base/api/v1/projects" -o "$probe/projects.json"
jq -e '.items | type == "array"' "$probe/projects.json" >/dev/null
retry_check check_index
retry_check check_robots
retry_check check_client_bundle
retry_check check_client_version
retry_check check_agent_submission_manifest
test "$(curl -sS --max-time 20 -o /dev/null -w '%{http_code}' "$base/api/v1/me")" = 401
