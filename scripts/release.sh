#!/bin/sh
# release.sh makes a release of the current commit: it makes the two tags of
# the version, then asks before it pushes them.
#
#   vX.Y.Z                   npm: it starts .github/workflows/release.yml
#   packages/core/go/vX.Y.Z  the Go module, which is in a folder
#
#   scripts/release.sh patch|minor|major|X.Y.Z [--dry-run] [--yes] [--tested]
#
# make tag patch (or minor, major) calls it. .github/workflows/tag.yml calls it
# with --yes --tested when ci is green on a commit of main with the subject
# tag(patch):, tag(minor):, tag(major): or tag(X.Y.Z):. With --tested, the
# commit is already on origin/main, and only the tags are pushed.
#
# There is no release commit, because the packages stay at 0.0.0 in the
# repository. scripts/pack.ts writes the version.

set -eu

cd "$(dirname "$0")/.."

bump="${1:-}"
dry=""
yes=""
tested=""

[ $# -gt 0 ] && shift

for arg in "$@"; do
  case "$arg" in
    --dry-run) dry=1 ;;
    --yes | -y) yes=1 ;;
    --tested) tested=1 ;;
  esac
done

# fail stops the release. A dry run only warns and goes on.
fail() {
  echo "release: $1" >&2

  [ -n "$dry" ] || exit 1
}

is_version() {
  echo "$1" | grep -qE '^[0-9]+\.[0-9]+\.[0-9]+$'
}

case "$bump" in
  patch | minor | major) ;;
  *)
    if ! is_version "${bump#v}"; then
      echo "usage: make tag patch|minor|major" >&2

      exit 2
    fi
    ;;
esac

branch="$(git rev-parse --abbrev-ref HEAD)"

if [ -z "$tested" ] && [ "$branch" != "main" ]; then
  fail "you are on $branch, not main."
fi

if [ -n "$(git status --porcelain)" ]; then
  fail "the working tree is not clean."
fi

git fetch --quiet --tags origin main

if [ -z "$tested" ] && ! git merge-base --is-ancestor FETCH_HEAD HEAD; then
  fail "origin/main has commits that main does not have. Pull first."
fi

done_before="$(git tag --points-at HEAD --list 'v*' | head -n 1)"

if [ -n "$done_before" ]; then
  fail "this commit already has the tag $done_before. If its release failed, run that workflow again."
fi

last="$(git tag --list 'v*' --sort=-v:refname | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | head -n 1 || true)"
last="${last:-v0.0.0}"

current="${last#v}"
major="$(echo "$current" | cut -d. -f1)"
minor="$(echo "$current" | cut -d. -f2)"
patch="$(echo "$current" | cut -d. -f3)"

case "$bump" in
  major) next="$((major + 1)).0.0" ;;
  minor) next="$major.$((minor + 1)).0" ;;
  patch) next="$major.$minor.$((patch + 1))" ;;
  *) next="${bump#v}" ;;
esac

npm_tag="v$next"
go_tag="packages/core/go/v$next"

echo "release: $last -> $npm_tag"

for tag in "$npm_tag" "$go_tag"; do
  if git rev-parse --quiet --verify "refs/tags/$tag" >/dev/null; then
    fail "the tag $tag already exists."
  fi
done

git --no-pager log --no-merges --format='  %h %s' "$(git rev-parse --quiet --verify "refs/tags/$last" >/dev/null && echo "$last..")HEAD"

if [ -n "$dry" ]; then
  echo "release: dry run, nothing written."

  exit 0
fi

if [ -n "$yes" ]; then
  answer=y
else
  printf "Push main, %s and %s to origin? [y/N] " "$npm_tag" "$go_tag"
  read -r answer
fi

if [ "$answer" != "y" ] && [ "$answer" != "Y" ]; then
  echo "release: stopped, nothing written."

  exit 0
fi

git tag "$npm_tag"
git tag "$go_tag"

set -- "$npm_tag" "$go_tag"

[ -n "$tested" ] || set -- main "$@"

# All or nothing. After a failure the tags go away, so that you can run it again.
if ! git push --quiet --atomic origin "$@"; then
  git tag -d "$npm_tag" "$go_tag" >/dev/null

  fail "the push failed, and the tags are removed."
fi

echo "release: pushed $npm_tag."
