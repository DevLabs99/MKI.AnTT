#!/usr/bin/env bash
# Build the developer download from a fixed allow-list. Never package a checkout, secrets or generated toolchains.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .build public
file=".build/mki-tools-$$.zip"
stage=$(mktemp -d .build/kit-XXXXXXXX)
trap 'rm -f "$file"; rm -rf "$stage"' EXIT
zip -qX "$file" NOTICE.md .gitignore package.json package-lock.json \
  native/pilot-guard/{Cargo.toml,Cargo.lock,build.rs,operators.txt,src/lib.rs} proofs/pilot/Policy.{antt,lean} \
  public/builds/pilot-guard.so src/pilot-{sdk.ts,records.ts,policy.ts,rpc.ts,api.ts,build.json,network.json} \
  scripts/{pilot-build.mjs,pilot-custody.mjs,pilot-http.ts} tests/{pilot.mjs,pilot-native.mjs,pilot-rehearsal.mjs,pilot-deployed.mjs} \
  proofs/transactions/Guard.{lean,antt} native/transaction-guard/{Cargo.toml,Cargo.lock,build.rs,src/lib.rs} \
  src/{transaction-sdk.ts,transaction-explorer.ts,transactions.ts,transaction-build.json,transaction-network.json} \
  tests/{transactions.mjs,transactions-native.mjs,transactions-deployed.mjs,fixtures/devnet-swap.json} public/builds/transaction-guard.so \
  scripts/{transactions.mjs,transaction-build.mjs} \
  lab/execution.mjs scripts/execution.mjs tests/{execution,execution-native}.mjs src/{execution.ts,execution-records.json,market.mjs} \
  lab/{genesis,job,server,network,directory,ecosystem}.mjs scripts/{genesis,genesis-compile,compile-native,monitor}.mjs \
  src/{genesis.ts,settlements.json,chain.ts,settlement-client.ts,pools.json,native-build.ts,templates.json} \
  samples/{rust,anchor}/{Cargo.lock,Cargo.toml,src/lib.rs} samples/anchor/Anchor.toml public/builds/{rust,anchor}.json \
  native/guard-sdk/{Cargo.toml,Cargo.lock,src/lib.rs} tests/{genesis,genesis-native}.mjs \
  docs/*.md native/engine/{Cargo.toml,Cargo.lock,src/lib.rs} \
  native/client/{Cargo.toml,Cargo.lock,build.rs,src/lib.rs} native/java/src/*.java \
  proofs/*.{lean,antt} proofs/programs/*.lean public/proofs/{index,replays}.json \
  public/licenses/*.txt public/engine/{examples.json,rattlec.wasm,interfaces.wasm,models.wasm,rattle_svm-0.1.0.wasm} \
  lab/{guard-run.mjs,fixtures/guard.rt} proofs/guards/Claim.{antt,lean} \
  src/{guard-client.ts,guard-source.json,guard-record.json,guards.ts,deployment.ts} \
  scripts/{guard-build,guard-sources,guard-devnet,guard-pilot,guards}.mjs tests/{devnet-vm,guards,guards-native}.mjs \
  release/counter.json scripts/{verified.mjs,verified-local.mjs,verified-tools.sh,guard-cost.mjs} tests/verified.mjs \
  src/{verified.ts,verified-records.json} lab/{vm.mjs,models.mjs,sequence.mjs,evidence.mjs} lab/clients/*.ts \
  lab/{fixtures/payout.rt,payout.mjs,prove.mjs,package.json,package-lock.json,guard.mjs,isolate.c} \
  src/{payout.ts,payout-record.json} tests/payout.mjs scripts/{payout,record-payout}.mjs \
  scripts/{release.mjs,release-io.mjs,rehearse.mjs,mki,accept.mts,bridge.sh,wasm.sh,registry.mjs,native-setup.sh,discovery.sh,rattler.sh,proof-worker.mjs} \
  tests/{replay,rehearsal,inspect,interfaces,rpc,tools,worker,catalogue,paired-checks}.mjs src/{engine.ts,replay.ts,rehearsal.ts,program.ts,workspace.ts,verification.ts,interfaces.ts,mki-sdk.ts,vendor/rattlec.js} agents/mki.mts
# Bundle the shared parser without the execution service.
mkdir "$stage/src"
cp lab/models.mjs "$stage/src/models.mjs"
(cd "$stage" && zip -qX "../../$file" src/models.mjs)
unzip -tq "$file"
mv "$file" public/mki-tools.zip
