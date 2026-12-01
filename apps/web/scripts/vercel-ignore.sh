#!/usr/bin/env bash
# Vercel's Ignored Build Step (`ignoreCommand` in vercel.json; a script because that field holds 256 characters).
# Exit 0 skips the build, exit 1 builds. Build minutes were 91% of the Vercel bill (2026-12-01).
#
# It skips only when every file changed since this branch's last successful deploy is on the list below, which the
# web build never ships. The list says what to skip, not what to build, so a new folder or package builds by default.
# Anything unclear builds: a wasted build costs cents, a skipped one leaves old code in production.
#
# The base is VERCEL_GIT_PREVIOUS_SHA, not HEAD^: one push can carry several commits, and after a failed or skipped
# deploy the changes still waiting must count. It needs `.git`, so `.vercelignore` must not list it
# (`lib/deploy.check.ts` checks that).
set -u

build() { echo "Build: $1"; exit 1; }

previous="${VERCEL_GIT_PREVIOUS_SHA:-}"
current="${VERCEL_GIT_COMMIT_SHA:-HEAD}"

[ -n "$previous" ] || build "no earlier successful deploy on this branch."
# A redeploy of the same commit is asked for by hand, usually to pick up a changed environment variable.
[ "$previous" != "$current" ] || build "redeploy of the same commit."
# Vercel clones only the latest commits, so the base can be missing.
git cat-file -e "$previous^{commit}" || build "the last deployed commit ($previous) is not in this clone."

# `top` makes each path start at the repo root: Vercel runs this in apps/web. Only `*.check.ts` files and tests read
# these folders. `--no-renames` lists both ends of a move, so moving a web file into one of them still builds.
changed=$(git diff --name-only --no-renames "$previous" "$current" -- ':(top)' \
  ':(top,exclude,glob)*.md' \
  ':(top,exclude).claude' \
  ':(top,exclude).github' \
  ':(top,exclude).zap' \
  ':(top,exclude)docs' \
  ':(top,exclude)plugins' \
  ':(top,exclude)supabase' \
  ':(top,exclude)tests' \
  ':(top,exclude)packages/clip-export' \
  ':(top,exclude)packages/editor-parity' \
  ':(top,exclude)packages/engine' \
  ':(top,exclude)packages/mcp-server' \
  ':(top,exclude)apps/web/e2e' \
  ':(top,exclude)apps/web/e2e-compat' \
  ':(top,exclude)apps/web/lighthouse' \
  ':(top,exclude)apps/web/scenarios') || build "git diff failed."

if [ -n "$changed" ]; then
  echo "$changed" | head -n 10
  build "the files above changed since $previous."
fi
echo "Skip: nothing the web build ships changed since $previous."
exit 0
