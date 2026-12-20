#!/usr/bin/env bash
# Prepare the optional x86-64 Linux cluster discovery client. No network participation on setup.
set -euo pipefail
cd "$(dirname "$0")/.."
base=$(realpath -m .tools/discovery)
rev=3527d4f10bc48b5024f413d5d74911910d9c6e9a
case "${1:-help}" in
  fetch)
    if [[ -e "$base" ]]; then echo "Already exists: $base"; exit 1; fi
    git init -q "$base"
    git -C "$base" remote add origin https://github.com/RattleSolana/Rattle-Solana-Client.git
    git -C "$base" fetch --depth 1 origin "$rev"
    git -C "$base" checkout -q --detach "$rev"
    echo "Review $base/README.md and follow the bootstrap instructions. Use a proved build for assurance."
    ;;
  devnet)
    [[ "$(git -C "$base" rev-parse HEAD)" = "$rev" ]] || exit 2
    [[ -x "$base/build/rattlesol" ]] || { echo "Build the discovery client before running it."; exit 2; }
    exec "$base/build/rattlesol" --cluster devnet
    ;;
  *) echo 'scripts/discovery.sh fetch | devnet';;
esac
