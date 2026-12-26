#!/bin/sh
# One-screen project status: branch, plan, blocks, defects, worktrees.
set -eu
cd "$(git rev-parse --show-toplevel)"
main=main
echo "branch:    $(git symbolic-ref --short -q HEAD || git rev-parse --short HEAD)"
echo "last:      $(git log -1 --format='%h %s (%cr)')"
echo "release:   $(git describe --tags --abbrev=0 --match 'v*' 2>/dev/null || echo none)"
echo "worktree:  $(git status --porcelain | wc -l) changed file(s)"
echo "unpushed:  $(git rev-list --count "origin/$main..$main" -- 2>/dev/null || echo all) commit(s) on $main"
awk '/^```/              { f = !f; next }
     f                  { next }
     /^## Block [0-9]/ && !s { s = substr($0, 4) }
     /^- \[/            { c[substr($0, 4, 1)]++ }
     END { printf "plan:      %s | done %d, doing %d, todo %d, blocked %d\n",
                  (s ? s : "no open block"), c["x"], c["~"], c[" "], c["!"] }' PLAN.md
grep -E '^- \[(~|!| )\] [0-9]' PLAN.md | cut -c1-110 | sed 's/^/           /' || true
echo "blocks:"
for b in $(git for-each-ref --sort=version:refname --format='%(refname:short)' 'refs/heads/block/'); do
    n=${b#block/}
    if git log --format=%s "$main" -- | grep -q "^block $n: "; then
        state="landed on $main"
    else
        state="open"
    fi
    printf '           %-10s %s\n' "$b" "$state"
done
echo "defects:   $(grep -cE '^## D-[0-9]+ \[ \]' DEFECTS.md || true) open"
echo "worktrees: $(( $(git worktree list | wc -l) - 1 ))"
