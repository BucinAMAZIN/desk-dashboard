#!/usr/bin/env bash
# Uploads this run's Linemate snapshots and graded files to this month's release.
# A GitHub release holds at most 1000 files, so a full month spills over into linemate-YYYY-MM-2, -3 and so on.
# A file that's already saved (like the injuries file, re-saved each run) is replaced where it is.
set -euo pipefail
dir=${1:-archive-out}
[ -d "$dir" ] || exit 0
files=$(find "$dir" -mindepth 2 -type f -name '*.json.gz')
[ -n "$files" ] || exit 0
month=$(TZ=America/New_York date +%Y-%m)
repo=${GITHUB_REPOSITORY:-BucinAMAZIN/desk-dashboard}
MAX=1000
declare -A where count
failed=0
tags=()
for n in "" -2 -3 -4 -5 -6 -7 -8 -9; do
  tag="linemate-$month$n"
  id=$(gh api "repos/$repo/releases/tags/$tag" --jq .id 2>/dev/null) || break
  tags+=("$tag")
  c=0; p=1
  while :; do
    names=$(gh api "repos/$repo/releases/$id/assets?per_page=100&page=$p" --jq '.[].name')
    [ -n "$names" ] || break
    while read -r nm; do where[$nm]=$tag; c=$((c+1)); done <<< "$names"
    p=$((p+1))
  done
  count[$tag]=$c
  echo "$tag holds $c files"
done
for f in $files; do
  d=$(basename "$(dirname "$f")")
  name="${d}_$(basename "$f")"
  cp "$f" "$dir/$name"
  tag=${where[$name]:-}
  if [ -z "$tag" ]; then
    for t in "${tags[@]}"; do if [ "${count[$t]}" -lt "$MAX" ]; then tag=$t; break; fi; done
    if [ -z "$tag" ]; then
      n=$(( ${#tags[@]} + 1 ))
      sfx=""; [ "$n" -gt 1 ] && sfx="-$n"
      tag="linemate-$month$sfx"
      gh release create "$tag" --title "Linemate snapshots $month$sfx" --notes "Linemate's whole board, saved three times a day by the ParlayBOT collector. File name: date_time-sport.json.gz (Eastern time). A month with more than 1000 files continues in linemate-$month-2, -3 and so on."
      tags+=("$tag"); count[$tag]=0
    fi
    count[$tag]=$(( ${count[$tag]} + 1 )); where[$name]=$tag
  fi
  if gh release upload "$tag" "$dir/$name" --clobber; then echo "saved $name to $tag"
  else echo "::warning::could not save $name to $tag"; failed=1; fi
done
exit "$failed"
