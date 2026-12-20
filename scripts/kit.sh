#!/usr/bin/env bash
# Build the developer download from a fixed allow-list. Never package a checkout, secrets or generated toolchains.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .build public
file=".build/mki-tools-$$.zip"
trap 'rm -f "$file"' EXIT
zip -qX "$file" NOTICE.md .gitignore package.json package-lock.json \
  docs/*.md native/engine/{Cargo.toml,Cargo.lock,src/lib.rs} \
  native/client/{Cargo.toml,Cargo.lock,build.rs,src/lib.rs} native/java/src/*.java \
  proofs/*.{lean,antt} proofs/programs/*.lean public/proofs/index.json \
  public/licenses/*.txt public/engine/{examples.json,rattlec.wasm,interfaces.wasm,models.wasm,rattle_svm-0.1.0.wasm} \
  scripts/{mki,accept.mts,bridge.sh,wasm.sh,registry.mjs,native-setup.sh,discovery.sh,rattler.sh} \
  tests/{inspect,interfaces,rpc,tools,worker,catalogue}.mjs src/{interfaces.ts,mki-sdk.ts,vendor/rattlec.js} agents/mki.mts
unzip -tq "$file"
mv "$file" public/mki-tools.zip
