#!/usr/bin/env bash
# The published site lives on the `site` branch as one commit, replaced on every run, so the live files
# (data.json, ledger files, player files, collector state) keep no history and the repo stops growing.
#   collector/site.sh restore  - put the newest live files from `site` into this checkout of main
#   collector/site.sh publish  - replace `site` with this checkout (main's files plus the live files)
#   collector/site.sh source   - print the branch GitHub Pages serves ("main", "site", or "unknown")
set -euo pipefail

LIVE=(parlay/data.json parlay/data-alt.json parlay/data-before.json parlay/ledger.json parlay/ledger-players parlay/ledger-games parlay/players parlay/teams.json parlay/team-plays.json collector/state)

case "${1:-}" in
  restore)
    if ! git fetch -q --depth 1 origin site 2>/dev/null; then echo "site branch not there yet; using main's copies"; exit 0; fi
    have=()
    for p in "${LIVE[@]}"; do
      if git cat-file -e "FETCH_HEAD:$p" 2>/dev/null; then have+=("$p"); fi
    done
    [ ${#have[@]} -eq 0 ] && { echo "site branch holds no live files"; exit 0; }
    # Files deleted on `site` (old seasons) must not come back from main's older copies.
    for p in "${have[@]}"; do rm -rf -- "$p"; done
    git checkout FETCH_HEAD -- "${have[@]}"
    git reset -q
    echo "restored ${#have[@]} live paths from site"
    ;;
  publish)
    touch .nojekyll
    export GIT_INDEX_FILE="${RUNNER_TEMP:-/tmp}/site-index"
    rm -f "$GIT_INDEX_FILE"
    git add -A -f -- . ':(exclude).github' ':(exclude)archive-out' ':(exclude)node_modules'
    tree=$(git write-tree)
    unset GIT_INDEX_FILE
    commit=$(git commit-tree "$tree" -m "Site $(TZ=America/New_York date '+%Y-%m-%d %H:%M ET') from main $(git rev-parse --short HEAD)")
    for i in 1 2 3; do git push -q -f origin "$commit:refs/heads/site" && { echo "published site $commit"; exit 0; }; sleep 5; done
    exit 1
    ;;
  source)
    b=$(gh api "repos/${GITHUB_REPOSITORY}/pages" --jq '.source.branch' 2>/dev/null || true)
    echo "${b:-unknown}"
    ;;
  *) echo "usage: $0 restore|publish|source"; exit 2 ;;
esac
