# Choose a regression test

Run from the repository root after `npm ci`.

| Change | Check |
| --- | --- |
| Compiler inputs, lock files or recorded evidence | `npm run test:replay` |
| Project imports and linked modules | `npm run test:workspace` |
| Proof history and saved passports | `node --test tests/verification.mjs` |
| Transaction fixtures | `npm run test:lab` after `npm run lab:prepare` |

For the browser flow, build the site with `npm run build` and install Chromium for Playwright. Run `OFFLINE=1 npm run test:replay-ui` for the bundled samples. Omit `OFFLINE=1` to include fresh jobs after [setting up the lab](../docs/lab.md).
