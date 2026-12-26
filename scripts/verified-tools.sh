#!/usr/bin/env bash
# Prepare the two pinned native checkers in a fresh Linux x86_64 directory.
set -euo pipefail
root=${1:?Supply an empty directory for the proof tools}
mkdir -p "$root"
root=$(cd "$root" && pwd)
if [[ -n $(ls -A "$root") ]]; then echo 'Use an empty tools directory' >&2; exit 1; fi
fetch() {
  curl --proto '=https' --proto-redir '=https' --retry 3 -fsSL "$1" -o "$root/$2"
  echo "$3  $root/$2" | sha256sum -c -
}
fetch https://github.com/leanprover/lean4/releases/download/v4.36.0/lean-4.36.0-linux.tar.zst lean.tar.zst 2b7ab1ed8b92d2e6abfaf41344823b510064dbc9c0260cac73eb496ab2dea6eb
mkdir "$root/lean"
tar -I zstd -xf "$root/lean.tar.zst" -C "$root/lean" --strip-components=1 --no-same-owner --wildcards '*/bin/lean' '*/lib/lean/Init*' '*/lib/lean/*.so'
"$root/lean/bin/lean" --version
rev=3237c1496bb7566637d2bacf51c67d8c984d4e56
fetch "https://codeload.github.com/anthropics/rattle/tar.gz/$rev" antt.tar.gz 4e5d430bc3da0ac290af65d97899923e08cb2941e95258d198666c8b752446f0
tar -xzf "$root/antt.tar.gz" --no-same-owner -C "$root" --strip-components=1 "rattle-$rev/antt"
rm "$root/antt.tar.gz" "$root/lean.tar.zst"
rustup toolchain install nightly-2026-08-15 --profile minimal
export CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 CARGO_PROFILE_RELEASE_OPT_LEVEL=1
backend=()
if [[ ${MKI_LOW_MEMORY:-0} == 1 ]]; then
  rustup component add rustc-codegen-cranelift-preview --toolchain nightly-2026-08-15
  backend=(-Zcodegen-backend --config 'profile.release.package.antt-elab.codegen-backend="cranelift"')
  export CARGO_PROFILE_RELEASE_CODEGEN_UNITS=256 CARGO_PROFILE_RELEASE_OPT_LEVEL=0 RUSTFLAGS="-Zthreads=1 -Cdebuginfo=0"
fi
cd "$root/antt"
cargo +nightly-2026-08-15 "${backend[@]}" build --release --locked -j "${MKI_JOBS:-1}" -p antt -p antt-core
