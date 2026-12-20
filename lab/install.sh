#!/bin/bash
# Only checked package artifacts and the reviewed worker release enter the runtime.
set -euo pipefail
exec 3>&1 1>&2
phase(){ echo "step $1" >&3; }
fetch(){ curl -fsSL --max-time 300 --retry 3 --retry-delay 2 "$1" -o "$2"; echo "$3  $2" | sha256sum -c; }
mkdir -p /opt/mki
install -d -m 0700 -o 1000 -g 1000 /opt/mki/community
if [[ -f isolate.c ]]; then cc -O2 -Wall -o .isolate isolate.c; fi
if [[ -f package-lock.json ]]; then
 phase 'installing litesvm'
 npm ci --ignore-scripts --no-audit --no-fund
fi
df -h /opt/mki /tmp
lean=/srv/mki/lean-4.36.0
mkdir -p "$lean"
if [[ -f /opt/mki/lean-cache.tgz ]]; then
 phase 'restoring lean'
 tar -xzf /opt/mki/lean-cache.tgz -C "$lean"
else
 phase 'fetching lean'
 fetch https://github.com/leanprover/lean4/releases/download/v4.36.0/lean-4.36.0-linux.tar.zst /tmp/lean.tar.zst 2b7ab1ed8b92d2e6abfaf41344823b510064dbc9c0260cac73eb496ab2dea6eb
 phase 'installing lean'
 node -e 'require("node:fs").createReadStream("/tmp/lean.tar.zst").pipe(require("node:zlib").createZstdDecompress()).pipe(process.stdout)' | tar -xf - -C "$lean" --strip-components=1 --no-same-owner --wildcards '*/bin/lean' '*/lib/lean/Init*' '*/lib/lean/*.so'
 rm /tmp/lean.tar.zst
 echo 'theorem sanity (n : Nat) : n ≤ n + 1 := by omega' >/tmp/Test.lean
 phase 'checking lean'
 "$lean/bin/lean" /tmp/Test.lean
 phase 'caching lean'
 tar -czf /opt/mki/tmp-lean.tgz -C "$lean" .
 mv /opt/mki/{tmp-lean,lean-cache}.tgz
fi
if [[ -f /opt/mki/antt-3237c14.tgz ]]; then
 phase 'restoring antt'
 echo "31bc7f853c6ca2584d73f80b20fb379b967b4749a63f323cab2d77f6c5b11294  /opt/mki/antt-3237c14.tgz" | sha256sum -c
 mkdir -p /srv/mki/antt-3237c14
 tar -xzf /opt/mki/antt-3237c14.tgz --no-same-owner -C /srv/mki/antt-3237c14
elif [[ ! -f /opt/mki/antt-3237c14/.ready ]]; then
 phase 'fetching antt'
 fetch https://codeload.github.com/anthropics/rattle/tar.gz/3237c1496bb7566637d2bacf51c67d8c984d4e56 /tmp/antt.tar.gz 4e5d430bc3da0ac290af65d97899923e08cb2941e95258d198666c8b752446f0
 phase 'extracting antt'
 mkdir -p /tmp/rattle
 tar -xzf /tmp/antt.tar.gz --no-same-owner -C /tmp/rattle --strip-components=1 'rattle-3237c1496bb7566637d2bacf51c67d8c984d4e56/antt'
 rm /tmp/antt.tar.gz
 phase 'installing rust'
 fetch https://static.rust-lang.org/rustup/dist/x86_64-unknown-linux-gnu/rustup-init /tmp/rustup-init dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13
 chmod 755 /tmp/rustup-init
 export CARGO_HOME=/tmp/cargo RUSTUP_HOME=/tmp/rustup RUSTUP_TOOLCHAIN=nightly-2026-08-15
 /tmp/rustup-init -y --no-modify-path --profile minimal --default-toolchain "$RUSTUP_TOOLCHAIN"
 phase 'compiling antt'
 export PATH="$CARGO_HOME/bin:$PATH" CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 CARGO_PROFILE_RELEASE_OPT_LEVEL=1
 (cd /tmp/rattle/antt && cargo build --release --locked -j 2 -p antt -p antt-core)
 dest=/opt/mki/antt-3237c14
 mkdir -p "$dest/target/release"
 cp -aL /tmp/rattle/antt/lib "$dest/"
 cp /tmp/rattle/antt/target/release/{antt,antt-core} "$dest/target/release/"
 rm -rf /tmp/cargo /tmp/rustup /tmp/rattle /tmp/rustup-init
 touch "$dest/.ready"
fi
phase 'starting worker'
