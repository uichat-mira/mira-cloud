#!/usr/bin/env bash
# Package only the numbered ciphertext and the authenticated completion marker.
set -Eeuo pipefail
umask 077
stage=$1
out=$2
manifest=$3
[[ "$manifest" == manifest.gcm || "$manifest" == drill-manifest.gcm ]]
archive="$stage/archive"
[[ -d "$archive" && ! -L "$archive" ]]
shopt -s nullglob dotglob
all=("$archive"/*)
files=()
for ((i=0;i<${#all[@]}-1;i++)); do files+=("$i.gcm"); done
[[ ${#files[@]} -ge 2 ]]
files+=("$manifest")
for name in "${files[@]}"; do
  file="$archive/$name"
  [[ -f "$file" && ! -L "$file" && -s "$file" ]]
done
tar --format=ustar -C "$archive" -cf "$stage/next.tar" -- "${files[@]}"
# Do not replace a fetchable generation with one the API will refuse.
[[ "$(wc -c < "$stage/next.tar")" -le 536870912 ]]
chown 1000:1000 "$stage/next.tar"
chmod 0400 "$stage/next.tar"
sync -f "$stage/next.tar"
# Both moves are local renames. Keep latest readable throughout either step.
if [[ -e "$out/latest.tar" ]]; then
  [[ "$manifest" == manifest.gcm ]]
  cp --reflink=auto --preserve=mode,ownership "$out/latest.tar" "$stage/previous.tar"
  mv -fT "$stage/previous.tar" "$out/previous.tar"
fi
mv -fT "$stage/next.tar" "$out/latest.tar"
sync -f "$out"
