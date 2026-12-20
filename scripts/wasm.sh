#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../native/engine"
cargo test --locked
cargo build --locked --target wasm32-unknown-unknown --release
cp target/wasm32-unknown-unknown/release/mki_models.wasm ../../public/engine/models.wasm
cd ../client
cargo build --locked --target wasm32-unknown-unknown --release
cp target/wasm32-unknown-unknown/release/mki_interfaces.wasm ../../public/engine/interfaces.wasm
