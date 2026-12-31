# VaultCMS Canvas · desktop beta

This is a locally built companion plugin for Obsidian desktop. It does not register itself as the default `.canvas` handler. Native Canvas remains available.

## Install in a test vault

1. With the app dependencies installed, run `npm run build:obsidian --prefix apps` from the repository root.
2. Extract `apps/obsidian/dist/vaultcms-canvas.zip` under the test vault's `.obsidian/plugins/`. The resulting `vaultcms-canvas` folder contains `main.js`, `manifest.json` and `licenses.txt`.
3. Review the plugin, reload Obsidian and enable **VaultCMS Canvas** in **Settings → Community plugins**. This build has not been submitted to the community directory.
4. Right-click a `.canvas` file and choose **Open in VaultCMS Canvas**. The command palette also offers **Open active board** and **Import a .canvas file**. Import creates a new file at the vault root. Rename duplicate files before importing.

Use **Save locally** or **Ctrl/Cmd+S** inside the editor to write edits, **Export .canvas** to download a copy or **Native Canvas** to save and open in the native editor. The view supports boards up to 256 KiB, 500 nodes and 1,000 connections. File references use paths; linked file contents are not loaded into this view. Extra JSON fields are preserved during ordinary edits to supported boards. Specific third-party plugin renderers and custom node types are unverified.

Before a local replacement, the plugin saves a copy in `_VaultCMS Backups/`. Closing a view with an unsaved draft also attempts to write a recovery file there. Save explicitly before closing Obsidian. Keep the backup folder private and review your sync and Git settings. If the original changed elsewhere, export the draft and compare before reopening.

## Optional manual cloud exchange

1. In a trusted VaultCMS browser session, open the destination workspace, vault and board. Create a blank board first if necessary. Choose **Obsidian → Generate Obsidian code**.
2. In the local plugin, choose **Cloud exchange**. Enter your trusted HTTPS server origin and paste the temporary code. HTTP is accepted only for `localhost` or `127.0.0.1` development. Verify the server before sending the code. The plugin does not store the code in its settings.
3. **Compare with cloud** retrieves that board's source. Review the paths and both versions. **Pull into local draft** requires a saved local board; review and save it separately. **Push and replace cloud board** immediately updates the private cloud source at the reviewed revision. Recompare after a conflict. Review cloud versions under **Files → File history**.
4. **Disconnect** in the comparison window or **Disconnect Obsidian** in the browser to revoke access. Each code allows reads and replacements on one board for up to one hour. Generating another code for the board, deleting it or signing out the issuing device ends access. Treat the code like a password. Transfers include raw board text, metadata, file paths and lesson answers. No linked notes, attachments or publication permission are granted.

No subscription or account is required for local editing. Manual exchange requires the updated VaultCMS API. The plugin does not poll the server. The endpoint is `/api/v1/obsidian/canvas`; keep authorization headers out of proxy logs.

Enter the **admin HTTPS origin only**, without the private login path. After signing in with MFA, the owner issues a one-hour bearer code for the selected board. The plugin needs no password, TOTP seed, browser session or login address. Connect to the VPN first if required. Interactive Cloudflare Access prompts cannot run inside this client; see [gateway options](../../SELF-HOSTING.md#obsidian-and-optional-access-controls).

## Verify

After building, run `node --test apps/obsidian/test.mjs` with Playwright Chromium installed or `TEST_BROWSER_PATH` set. This runs the packaged plugin in a simulated desktop host. By default the test simulates cloud responses. To exercise push and pull against the built API, set `TEST_MONGODB_URI` to a disposable loopback MongoDB instance as described in the [cloud verification instructions](../README.md#verify). The cloud integration suite separately checks token scope, expiry, revocation and revision conflicts. A real Obsidian desktop trial is still required.
