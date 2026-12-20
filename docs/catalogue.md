# Optional team submissions

By default the Archive and Verify desks write to the current browser. The portable edition always uses that mode. The optional catalogue adds a local HTTP service and operator review. Set up JDK 21, Node 22.18 or newer and run npm ci first.

In one terminal, run `scripts/mki catalogue serve`. In a second terminal, run `VITE_TEAM_CATALOGUE=1 npm run dev`. The UI uses a same-origin proxy to the separate loopback catalogue at port 41918. Open the app at http://127.0.0.1:5173.

1. Add the program ID and source under Verify. After a positive byte comparison, choose **Submit to team** and review the sharing prompt. It sends source and the devnet address to the catalogue operator. Never submit keys or confidential source.
2. The service builds the submitted program and reads its deployed bytes from devnet independently. Failed checks are excluded. The review queue is private and limited to 64 entries.
3. On the host run `scripts/mki catalogue list` and read the queued JSON as plain data. Review source, address, authority and suitability. Do not execute submitted code.
4. For an approved entry run `scripts/mki catalogue approve DIGEST` using its full filename without the extension. The operator command checks the pending file digest, recompiles and rereads devnet before publishing to the shared list. The browser has no approval endpoint. Refresh the page to see accepted records.
5. Move declined or retired JSON files from pending or approved into a private archive. The approved list is limited to 64 entries. A prior result can become stale after an upgrade. Recheck before relying on one.

Use MKI_CATALOGUE_DIR to set persistent storage, outside the web root. The default is .catalogue in the working directory. For a private team installation, build the frontend with VITE_TEAM_CATALOGUE=1, set MKI_ORIGIN to the exact HTTPS origin and proxy only /api/catalogue to 127.0.0.1:41918. Put the service behind team authentication, request limits and TLS. The origin check is not authentication. Never proxy the native proof worker on 41917.

Run `node tests/catalogue.mjs` for a full local round trip with the public unlock example. The test uses a disposable directory, rejects bad submissions, rereads devnet and never submits a transaction.
