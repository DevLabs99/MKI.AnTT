#!/usr/bin/env bash
# Recreate the isolated developer toolchain. Run from an x86-64 Linux checkout.
set -euo pipefail
cd "$(dirname "$0")/.."
for cmd in git elan rustup cargo python3 gcc javac java; do command -v "$cmd" >/dev/null || { echo "Install $cmd first" >&2; exit 2; }; done
mkdir -p .tools
tools=$(realpath .tools)
checkout(){
  local folder=$1 project=$2 rev=$3
  if [[ ! -e "$folder" ]]; then
    git init -q "$folder"
    git -C "$folder" remote add origin "https://github.com/$project.git"
  fi
  if ! git -C "$folder" cat-file -e "$rev^{commit}" 2>/dev/null; then
    git -C "$folder" fetch --depth 1 origin "$rev"
  fi
  git -C "$folder" checkout -q --detach "$rev"
  [[ "$(git -C "$folder" rev-parse HEAD)" = "$rev" ]]
  git -C "$folder" diff --quiet HEAD || { echo "Modified dependency at $folder. Use a clean checkout."; exit 1; }
}
checkout "$tools/rattle" anthropics/rattle 3237c1496bb7566637d2bacf51c67d8c984d4e56
checkout "$tools/lean-svm" aeyakovenko/lean-svm a35d0e97a56f936c8ea89a77ed597cb1fc9e4d4c
checkout "$tools/rattlec" RattleSolana/rattlec 109dccc01e11351735b1d96b33fba8f4c6960118
checkout "$tools/rattler" RattleSolana/Rattler 398be33953f8d4a4028fc7d12a310d4cb45351df
for version in 4.35.0 4.36.0; do elan toolchain install "leanprover/lean4:v$version"; done
rustup toolchain install nightly-2026-08-15 --profile minimal
export RUSTUP_TOOLCHAIN=nightly-2026-08-15
rustup target add wasm32-unknown-unknown
# No cross-language build overlap. The elaborator and compiler can each require substantial memory.
( cd "$tools/rattle/antt"
  CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_OPT_LEVEL=1 \
    cargo build --locked --release -j 3 -p antt -p antt-core
  cargo build --release --offline --manifest-path mathlib/tools/translate/Cargo.toml --target-dir "$tools/translator"
)
cargo build --release --locked --manifest-path "$tools/rattlec/Cargo.toml" --bin rattlec
( cd "$tools/lean-svm" && LEAN_NUM_THREADS=${LEAN_NUM_THREADS:-3} lake build lean-svm Examples.Noop Examples.Counter )
echo "export ANTT='$tools/rattle/antt'" > .tools/env
echo "export LEAN_SYSROOT='$(ELAN_TOOLCHAIN=leanprover/lean4:v4.36.0 lean --print-prefix)'" >> .tools/env
echo "export LEAN35='$(ELAN_TOOLCHAIN=leanprover/lean4:v4.35.0 lean --print-prefix)'" >> .tools/env
echo "export LEANSVM='$tools/lean-svm'" >> .tools/env
echo "export MKI_TR='$tools/translator/release/tr'" >> .tools/env
echo "export RUSTUP_TOOLCHAIN=nightly-2026-08-15" >> .tools/env
echo "export PATH='$(ELAN_TOOLCHAIN=leanprover/lean4:v4.36.0 lean --print-prefix)/bin:$tools/rattlec/target/release:$tools/rattle/antt/target/release':\$PATH" >> .tools/env
source .tools/env
scripts/wasm.sh
scripts/mki lean proofs/Fee.lean
scripts/mki antt proofs/Fee.antt
echo 'Run source .tools/env in each new terminal.'
