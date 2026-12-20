#!/usr/bin/env bash
# Based on Anthropic's antt/mathlib/tools/run.sh, Apache-2.0.
# Copyright 2026 Anthropic PBC. Adapted to check a local declaration instead of Mathlib.
set -euo pipefail
if (( $# != 3 )); then echo 'Usage: scripts/bridge.sh source.lean theoremName output-directory' >&2; exit 2; fi
[[ "$2" =~ ^[A-Za-z_][A-Za-z0-9_.]*$ ]] || exit 2
: "${ANTT:?Set ANTT to the upstream antt directory}" "${LEAN35:?Set LEAN35 to Lean 4.35.0}"
root=$(realpath "$ANTT")
tr="$root/mathlib/tools/translate"
out=$(realpath -m "$3"); mkdir -p "$out"
work=$(mktemp -d "${TMPDIR:-/tmp}/mki-bridge.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
export LEAN_SYSROOT=$(realpath "$LEAN35")
export PATH="$LEAN_SYSROOT/bin:$root/target/release:$PATH" LEAN_PATH="$work/lean"
export JOBS=${JOBS:-2} TR_THREADS=${JOBS:-2} LEAN_STACK_SIZE_KB=200000
[[ "$(lean --version)" == *"version 4.35.0,"* ]] || { echo 'Need Lean 4.35.0 for this translator'; exit 2; }
mkdir -p "$work/lean" "$work/out"
cp "$1" "$work/lean/Model.lean"
cp -rL "$tr/base" "$work/base"
if [[ -z "${MKI_TR:-}" ]]; then
  cargo build --release --offline --manifest-path "$tr/Cargo.toml" --target-dir "$work/build"
  MKI_TR="$work/build/release/tr"
fi
echo "Checking Lean declaration $2"
(cd "$work/lean" && lean -E hasSorry -o Model.olean Model.lean)
(cd "$tr/lean" && lean -c "$work/lean/Dump.c" Dump.lean && leanc -O2 -o "$work/lean/dump" "$work/lean/Dump.c" dump.c)
(cd "$work/base" && lean -o "$work/lean/TrOv.olean" TrOv.lean)
ulimit -s hard
"$work/lean/dump" "$work/overrides.dump" -a TrOv
"$work/lean/dump" "$work/lean.dump" -i Model -r "$2"
TR_OV="$work/overrides.dump" "$MKI_TR" run "$work/lean.dump" "$work/out" "$work/base" "$2"
python3 "$root/mathlib/tools/check.py" "$work" "$root" "$2"
mkdir -p "$out/statements"; cp -r "$work/statements/." "$out/statements/"
if [[ -f "$work/out/draft/Model.antt" ]]; then cp "$work/out/draft/Model.antt" "$out"; fi
