# VaultCMS v3.1.0 · Knowledge Explorer

Publish selected Obsidian notes, attachments, and Canvas boards as a static website on Cloudflare Workers. Choose one ZIP from the release assets:

| ZIP | Use it if you want to |
| --- | --- |
| `Vault-Site-Studio.zip` | Install the Studio plugin in your existing Obsidian vault and publish a reviewed export. |
| `Obsidian-Vault-Template.zip` | Try the demo vault or give Cloudflare Workers Builds the source files to rebuild the site on each push. |

## What's new

- **Advanced search:** press `/` and try `tag:markdown -tag:diff`, `"publishing guide"`, or `type:pdf OR type:canvas`. Close matches for typos appear after exact results.
- **Graph filters:** choose **Connections** to isolate orphan notes, find missing incoming or outgoing links, or explore one relationship type.
- **Publishing health:** Vault Site Studio 2.1 and the local review page flag duplicate content, orphan notes, unlisted files, and attachments with no note or Canvas references. Check the site size before exporting.

After upgrading Studio, build a new preview and redeploy the site to give readers the updated search and graph.

## Vault Site Studio: install in an existing vault

1. Extract `Vault-Site-Studio.zip`. In Obsidian desktop 1.11 or newer, install it by copying the entire `vault-site-settings/` folder, including `engine/`, into your vault's `.obsidian/plugins/` directory. If upgrading an earlier version, disable it and back up its folder and `_Site.md` first. See the included `START-HERE.md` for details.
2. Restart Obsidian, enable **Vault Site Studio** in **Settings → Community plugins**, and run **Open Vault Site Studio** from the command palette (`Ctrl/Cmd + P`).
3. In **Content**, choose what to publish and save your settings. Open **Preview & publish → Build preview** and review the included files. **Unlisted** items are still public to anyone with the link.
4. Choose **Export to Downloads**. The export contains the prebuilt `dist/` and its `wrangler.toml`. Deploy from that export folder, or use the prebuilt option under **Automatic deployment on push** below.

## Full template: open the demo or build from source

1. Extract `Obsidian-Vault-Template.zip`. Open `obsidian-vault-template/vault/` as a vault in Obsidian. Enable **Vault Site Studio** under **Community plugins** and run **Open Vault Site Studio**. The demo already includes the plugin and its engine.
2. You can deploy the packaged `dist/` from `obsidian-vault-template/` to try the demo. After editing the vault or saving new publishing settings, run `npm run build` from `obsidian-vault-template/` to regenerate `dist/`. The source build requires Node.js 22 or newer.
3. For automatic rebuilds, push the contents of `obsidian-vault-template/` to your Git repository, including `dist/`, which contains the reader files the build uses. Use a private repo if the vault contains drafts or private notes.

## Deploy directly to Cloudflare Workers

1. Open the Studio export folder or the extracted template root. Both contain `wrangler.toml` alongside `dist/`.
2. In `wrangler.toml`, set `name` to your Cloudflare Worker name. The supplied config disables `workers.dev` and preview URLs. To use a [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), uncomment the sample `[[routes]]` entry and replace `vault.example.com` with a hostname in your Cloudflare zone. Configure [Cloudflare Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) before exposing a site that requires sign-in. For an intentionally public `workers.dev` site, set `workers_dev = true` instead.
3. With Node.js 22 or newer, sign in to Cloudflare if needed and deploy:

   ```sh
   npx wrangler login
   npx wrangler deploy
   ```

Wrangler uses the supplied `[assets]` configuration to upload `./dist`. Open the configured URL after deployment and check the homepage, a note, and an attachment.

## Automatic deployment on push

Connect the repository and production branch to your Worker in [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/). Set the **Root directory** to the folder containing `wrangler.toml`, and match its `name` to the Worker you connected.

| Repository contents | Build command | Deploy command |
| --- | --- | --- |
| Full template source (`vault/`, `scripts/`, `dist/`, and `wrangler.toml`) | `npm run build` | `npx wrangler deploy` |
| Prebuilt Studio export (`dist/` and `wrangler.toml` only) | Leave blank | `npx wrangler deploy` |

Use Node.js 22 or newer for the build environment. With the full template, a push rebuilds the site from the vault and deploys the result. With the Studio export, keep your configured `wrangler.toml` in the repository and replace `dist/` with each newly reviewed export before pushing.
