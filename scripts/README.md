# Rebuilding an artifact

Run these commands from the repository root. The two recording commands replace the checked-in evidence and require the corresponding native tools.

| Output | Command | Script |
| --- | --- | --- |
| Proof library | `npm run proofs` | [registry.mjs](registry.mjs) |
| Example locks and lab receipts | `npm run release:record` | [record-replays.mjs](record-replays.mjs) |
| Developer kit | `npm run kit` | [kit.sh](kit.sh) |
| Offline workbench | `npm run portable` | [portable.mjs](portable.mjs) |

To check the current records without replacing them, run `npm run release:check -- --all --reference`. Build the kit before the offline page so the page embeds the latest ZIP.
