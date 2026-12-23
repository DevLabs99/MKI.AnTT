# From Compile to the release report

1. [Editor.tsx](Editor.tsx) or [Workspace.tsx](Workspace.tsx) passes the entry point and source files to [program.ts](program.ts).
2. [worker.ts](worker.ts) loads the selected compiler. [engine.ts](engine.ts) builds the program and hashes the inputs and output.
3. **Check release** in [Release.tsx](Release.tsx) starts an independent build. [replay.ts](replay.ts) compares the bytes and the two manifests.

The [command-line checker](../scripts/release.mjs) imports the same engine and comparison code. Changes to the lock format affect both paths.
