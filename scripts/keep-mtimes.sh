#!/bin/sh
# Fresh checkouts give every file a new mtime, and cargo rebuilds every
# workspace crate whose sources look newer than its last build. This puts
# back the mtime a file had last time when its content is unchanged, so
# only crates that really changed get rebuilt. Usage: keep-mtimes.sh STATE
set -eu

state=$1
mkdir -p "$(dirname "$state")"
current=$(mktemp)
next=$(mktemp)
trap 'rm -f "$current" "$next"' EXIT

git ls-files -- Cargo.toml Cargo.lock rust-toolchain.toml crates services \
    | while IFS= read -r path; do
        [ -f "$path" ] && printf '%s\t%s\n' "$(git hash-object -- "$path")" "$path"
    done > "$current"

restored=0
if [ -f "$state" ]; then
    while IFS="$(printf '\t')" read -r hash mtime path; do
        if [ -f "$path" ] && grep -qxF "$(printf '%s\t%s' "$hash" "$path")" "$current"; then
            touch -m -d "@$mtime" "$path"
            restored=$((restored + 1))
        fi
    done < "$state"
fi

while IFS="$(printf '\t')" read -r hash path; do
    printf '%s\t%s\t%s\n' "$hash" "$(stat -c %Y "$path")" "$path"
done < "$current" > "$next"
mv "$next" "$state"
echo "kept the mtime of $restored of $(wc -l < "$current") files"
