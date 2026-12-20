#!/usr/bin/env bash
# Install the command-line framework into the project's private tools directory.
set -euo pipefail
cd "$(dirname "$0")/.."
tools=$(realpath -m .tools)
mkdir -p "$tools"
RUSTUP_TOOLCHAIN=stable cargo install --locked --root "$tools" \
  --git https://github.com/RattleSolana/Rattler --rev 398be33953f8d4a4028fc7d12a310d4cb45351df rattle-cli
"$tools/bin/rattle" --help
printf 'Installed in %s/bin. Add this folder to PATH to use rattle.\n' "$tools"
