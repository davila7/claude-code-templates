#!/usr/bin/env bash
# nightly-dream: read-only evidence gathering for the end-of-day review.
# Prints the state of the current repository as plain sections. It never
# commits, pushes, stashes, fetches or writes files. Every gh call is optional,
# limited to 20 seconds and skipped when gh is missing or logged out.
# Requirements: git; optional gh. Works with bash 3.2 (macOS) and GNU/BSD tools.

set -u

SINCE="${1:-24 hours ago}"
LIMIT=20

# run_limited CMD...: run a command, kill it after $LIMIT seconds.
run_limited() {
  if command -v timeout >/dev/null 2>&1; then timeout "$LIMIT" "$@"; return $?; fi
  if command -v gtimeout >/dev/null 2>&1; then gtimeout "$LIMIT" "$@"; return $?; fi
  "$@" &
  local pid=$!
  ( sleep "$LIMIT"; kill "$pid" 2>/dev/null ) &
  local watcher=$!
  wait "$pid" 2>/dev/null
  local rc=$?
  kill "$watcher" 2>/dev/null
  wait "$watcher" 2>/dev/null
  return $rc
}

file_mtime() {
  local epoch
  epoch="$(stat -c %Y "$1" 2>/dev/null || stat -f %m "$1" 2>/dev/null)" || return 1
  date -d "@$epoch" '+%Y-%m-%d %H:%M' 2>/dev/null || date -r "$epoch" '+%Y-%m-%d %H:%M' 2>/dev/null
}

section() { printf '\n## %s\n' "$1"; }
MARKERS='(^|[^A-Za-z0-9_])(TODO|FIXME|HACK|XXX)([^A-Za-z0-9_]|$)'

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "NOT_A_GIT_REPO: $(pwd)"
  echo "Fall back to the conversation, TODO files and the project's notes."
  exit 0
fi

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT" || exit 0

section "Repository"
echo "root: $ROOT"
echo "now: $(date '+%Y-%m-%d %H:%M %Z')"
BRANCH="$(git symbolic-ref --quiet --short HEAD 2>/dev/null)"
echo "branch: ${BRANCH:-DETACHED}"
echo "head: $(git rev-parse --short HEAD 2>/dev/null)"
DEFAULT="$(git symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null | sed 's#^origin/##')"
if [ -z "$DEFAULT" ]; then
  for b in main master trunk; do
    if git show-ref --verify --quiet "refs/remotes/origin/$b" || git show-ref --verify --quiet "refs/heads/$b"; then DEFAULT="$b"; break; fi
  done
fi
echo "default_branch: ${DEFAULT:-unknown}"
ME="$(git config user.email 2>/dev/null)"
ME_NAME="$(git config user.name 2>/dev/null)"
UPSTREAM="$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null)"
if [ -n "$UPSTREAM" ]; then
  echo "upstream: $UPSTREAM (ahead $(git rev-list --count "$UPSTREAM"..HEAD 2>/dev/null), behind $(git rev-list --count HEAD.."$UPSTREAM" 2>/dev/null))"
else
  echo "upstream: none (commits on this branch exist only locally)"
fi
FH="$(git rev-parse --git-path FETCH_HEAD)"
if [ -f "$FH" ]; then
  echo "last_fetch: $(file_mtime "$FH" || echo unknown) (remote-tracking refs are only as fresh as this)"
else
  echo "last_fetch: never"
fi
if [ -d "$(git rev-parse --git-path rebase-merge)" ] || [ -d "$(git rev-parse --git-path rebase-apply)" ]; then echo "IN_PROGRESS: rebase"; fi
if [ -f "$(git rev-parse --git-path MERGE_HEAD)" ]; then echo "IN_PROGRESS: merge"; fi
if [ -f "$(git rev-parse --git-path CHERRY_PICK_HEAD)" ]; then echo "IN_PROGRESS: cherry-pick"; fi

section "Uncommitted changes"
git status --short --untracked-files=normal 2>/dev/null | head -40
git diff --stat HEAD 2>/dev/null | tail -1

section "Stashes"
git stash list --date=short 2>/dev/null | head -10

section "My commits since: $SINCE (local and remote-tracking branches)"
if [ -n "$ME$ME_NAME" ]; then
  git log --branches --remotes --no-merges --fixed-strings \
    --author="${ME:-$ME_NAME}" --author="${ME_NAME:-$ME}" --since="$SINCE" \
    --date=format:'%Y-%m-%d %H:%M' --pretty='%h %ad [%D] %s' 2>/dev/null | head -30
else
  echo "unknown author (git config user.email and user.name are unset)"
fi
echo "### Others in the same window (incl. bots)"
git log --branches --remotes --no-merges --since="$SINCE" --pretty='%an|%ae' 2>/dev/null \
  | grep -vF -e "|${ME:-<none>}" | cut -d'|' -f1 | sort | uniq -c | sort -rn | head -8

section "Local branches with unpushed commits"
git for-each-ref --format='%(refname:short) %(upstream:short) %(upstream:track)' refs/heads 2>/dev/null \
  | awk '$2=="" {print $1" (no upstream)"; next} /ahead/ {print}' | head -20

section "Worktrees"
git worktree list 2>/dev/null | head -20

section "TODO/FIXME added in uncommitted work or my recent commits"
{
  git diff -U0 HEAD 2>/dev/null
  if [ -n "$ME$ME_NAME" ]; then
    git log --no-merges --fixed-strings --author="${ME:-$ME_NAME}" --author="${ME_NAME:-$ME}" \
      --since="$SINCE" -n 50 -p -U0 --pretty=format: 2>/dev/null
  fi
} | cut -c1-240 | grep -E '^\+[^+]' | grep -E "$MARKERS" | sed 's/^+[[:space:]]*//' | sort -u | head -20
git ls-files -o --exclude-standard 2>/dev/null | head -50 | while IFS= read -r f; do
  [ -f "$f" ] && grep -nE "$MARKERS" -- "$f" 2>/dev/null | head -3 | cut -c1-200 | sed "s#^#$f:#"
done | head -15

section "Previous dream"
LAST="$(ls -1t .dreams/*.md 2>/dev/null | head -1)"
if [ -n "$LAST" ]; then
  echo "file: $LAST"
  sed -n '1,60p' "$LAST"
else
  echo "none"
fi
if git check-ignore -q .dreams/x.md 2>/dev/null; then
  echo "dreams_ignored_by_git: yes"
else
  echo "dreams_ignored_by_git: no"
fi

section "Project notes that may hold a plan"
for f in TODO.md TODO ROADMAP.md NEXT.md HANDOFF.md .claude/HANDOFF.md docs/ROADMAP.md; do
  if [ -f "$f" ]; then
    c="$(git log -1 --format=%cs -- "$f" 2>/dev/null)"
    echo "$f (last commit ${c:-none, untracked})"
  fi
done
ls -1t .claude/handoffs/*.md 2>/dev/null | head -3

section "GitHub"
if ! command -v gh >/dev/null 2>&1; then
  echo "gh: not installed (PRs, issues and CI not checked)"
  exit 0
fi
if ! run_limited gh auth status >/dev/null 2>&1; then
  echo "gh: not logged in or not reachable (PRs, issues and CI not checked)"
  exit 0
fi
echo "### My open PRs"
run_limited gh pr list --author @me --state open --limit 15 \
  --json number,title,isDraft,reviewDecision,updatedAt,headRefName,statusCheckRollup \
  --jq '.[] | "#\(.number) \(if .isDraft then "[draft] " else "" end)\(.title) | branch \(.headRefName) | review \(.reviewDecision // "none") | failing: \([.statusCheckRollup[]? | select((.conclusion // .state // "") | test("FAILURE|ERROR|TIMED_OUT|CANCELLED|ACTION_REQUIRED")) | (.name // .context)] | join(", ") | if . == "" then "none" else . end) | updated \(.updatedAt)"' 2>&1 | head -15
echo "### PRs waiting for my review"
run_limited gh pr list --search "review-requested:@me" --state open --limit 10 \
  --json number,title,author,updatedAt \
  --jq '.[] | "#\(.number) \(.title) by \(.author.login) | updated \(.updatedAt)"' 2>&1 | head -10
echo "### Issues assigned to me"
run_limited gh issue list --assignee @me --state open --limit 10 \
  --json number,title,labels,updatedAt \
  --jq '.[] | "#\(.number) \(.title) \([.labels[].name | "[" + . + "]"] | join("")) | updated \(.updatedAt)"' 2>&1 | head -10
CI_BRANCHES="${DEFAULT:-}"
if [ -n "${BRANCH:-}" ] && [ "${BRANCH:-}" != "${DEFAULT:-}" ]; then CI_BRANCHES="$CI_BRANCHES $BRANCH"; fi
for b in $CI_BRANCHES; do
  echo "### Latest CI runs on $b"
  run_limited gh run list --branch "$b" --limit 4 \
    --json workflowName,conclusion,status,createdAt \
    --jq '.[] | "\(.workflowName): \(.status) \(.conclusion // "") (\(.createdAt))"' 2>&1 | head -4
done
exit 0
