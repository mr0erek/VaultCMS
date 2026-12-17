# Vault Site Studio · Quick start

Use your current vault or try the bundled demo first. Studio is an independent companion for this website template. The official Vault CMS dashboard is optional. You can keep your theme, community plugins and folder structure.

## Install in your own vault

1. Unzip **`Vault-Site-Studio.zip`**. In the extracted folder, find `vault-site-settings` next to `START-HERE.md`. To build the ZIP from a Git checkout, see **Package** in the project README.
2. Copy that **whole folder**, including `engine/`, to `<your vault>/.obsidian/plugins/`. If you customized Obsidian's configuration folder, use that location. On Windows, enable **View → Show → Hidden items** if needed. Keep your existing vault settings. If upgrading the earlier plugin, disable it first and back up its folder and `_Site.md`.
3. Restart Obsidian. Open **Settings → Community plugins**. Review the plugin, then enable **Vault Site Studio**. This is a manually installed plugin. Only install code you trust.
4. Open the command palette with **Ctrl/Cmd + P** and run **Open Vault Site Studio**. The sliders icon on the ribbon also opens it.

For the demo, unzip the full template and open its **vault** folder in Obsidian. Studio is already included. A Git checkout builds the bundled renderer with `npm run studio` first.

## Publish a first site

1. Open **Content**. Choose **Published** next to one folder. Expand it to give specific files a different rule. New files inherit their folder rule when you rebuild. The most specific rule wins. Search includes the full path. Use **Make all private** to clear all rules.
2. Open **Navigation**. Automatic navigation follows the published folders. In **Hybrid**, click **Add** to pin a file, folder, tag, page or external link. Drag a row to move it or use its move buttons. The position menu also offers header and footer links. **Manual** shows your own list and any automatic directory you explicitly add.
3. Open **Homepage**. Automatic mode prefers a published root note named Home, Index or Start Here, in that order. Otherwise it makes an overview. Choose a specific note, Canvas or preset, or arrange custom sections. Empty sections disappear.
4. Under **Identity & SEO**, edit the title and headline. Under **Images**, choose your own logo, favicon and cover. Selecting a picture copies its pixels to your public profile even when the original folder is private. Choose only pictures you intend to share. Choose a preset, fonts and colors in **Appearance**. Save settings.
5. Open **Preview & publish → Build preview**. Check the links, all included files and phone view. Follow direct links for unlisted files. Resolve issues, then rebuild. The preview is local to the desktop. Closing the editor closes the preview. Changes to notes or settings require a fresh build.
6. Choose **Export to Downloads**. A new folder contains **dist** and a Cloudflare configuration file. Upload only the contents of **dist** to static hosting. Keep your vault, local reviews, settings and source repository private.

**Desktop requirement.** The bundled preview uses Obsidian desktop's Node runtime with synchronous ES module support (Node 22.13+ recommended). On mobile you can edit and save settings. If the desktop runtime cannot load the bundled renderer, update the Obsidian installer or use the command-line workflow below.

## Publishing health

Choose **Preview & publish → Build preview**. The dashboard counts notes and attachments in the export, including unlisted items. Site size includes the reader, fonts, and other assets before compression. Expand any finding to open the files in the local preview.

- **Orphan notes** have no connections to other notes in the listed graph. Links to self and unlisted notes don't count.
- **Attachments without references** have no detected references from included notes or Canvas boards. A file may still be useful through a menu or a direct link.
- **Duplicate groups** contain notes with identical nonempty Markdown bodies after trimming and normalizing line endings, or attachments with identical bytes. Frontmatter can differ.
- **Unlisted files** stay in the exported site data. Switch them to **Private** to exclude them.

These findings are advisory. Studio still requires you to resolve build errors and broken references before exporting. The dashboard stays in the local preview.

## Example with a study vault

Set `Docs/Notes/Gate_prep` to Published. Under **Navigation → Directory labels**, label it **Subjects**. To put this nested folder directly at the top of the menu, use Hybrid and add a Folder pointing to that path. Add your syllabus note and its linked PDFs to the content selection. Choose the syllabus as the homepage. Add a PDF inside the selected folder and build again. Your label survives and the new PDF appears.

**Import bookmark group** copies only the selected group's supported published files, folders and external links. Nested groups are flattened during import. Check external destinations. Searches, heading shortcuts and graphs are skipped. This is an import, so later bookmark changes need another import.

**Presets** stores independent profiles in this vault's plugin data. Loading a profile replaces the current draft. Settings backups include paths, publication rules and project descriptions. Keep those backups outside your publish folders. Theme exports contain appearance only.

## Privacy checks

- **Private** items are omitted. **Unlisted** items are public files. Their content is in the downloadable site index and they can be opened by direct links. **Hidden from navigation** only changes the menu.
- New vaults start with no published files. Earlier templates without Studio rules keep the previous all-regular-folders selection when upgraded. Review it before saving. The demo explicitly selects its four example folders.
- Paths starting with a dot or underscore are ignored. Draft notes and notes with publishing disabled are excluded. Keep private attachments in private folders too. All ordinary files in selected folders can be copied, including unlinked media. A public note can disclose text, filenames, references and properties written inside it. Review the output before sharing.
- Settings are saved in `_Site.md`. The Markdown body survives a save. YAML comments and formatting may change. Save checks for conflicting edits. Renames made with Studio running update saved path references. For bulk moves or changes made outside Obsidian, review missing paths. Explicit note IDs preserve existing links across moves.
- Only use trusted custom CSS. It is included in the public stylesheet. Use **Reset to site default** on the website if a visitor preference is hiding your new defaults.
- The static reader has no write access to your vault. Studio never sends your GitHub token in exported files. Other installed sync plugins may have separate rules. Review them before saving.

## GitHub and Cloudflare

You can skip GitHub and use the local export. The optional GitHub action creates a commit containing the reviewed **dist/** directory on an initialized branch. Use a dedicated repository or branch, preferably private, with a first commit and no existing dist folder. Studio refuses an unmanaged dist directory and checks previously published file hashes. It does not force-push.

1. In **Preview & publish** open **Publish to GitHub**. Enter the repository, branch and a fine-grained token limited to this repository with Contents read/write. Use the confirmation to verify the destination. The token is held for that request only. The per-file limit in this uploader is 25 MiB. Use the local export for larger vault files and check your host's limits.
2. For automatic deployment, connect that branch once in Cloudflare Workers Builds. This branch contains prebuilt files. Use a Workers static assets project targeting `./dist`, with no vault build command. A deployment command for an existing Worker is `npx wrangler deploy --assets ./dist --name YOUR-WORKER-NAME`. Keep the Worker name and access controls specific to your account. A GitHub commit alone does not verify a Cloudflare deployment.
3. The included `wrangler.toml` keeps workers.dev and preview URLs disabled by default. Configure your own routes and access before deploying. A public branch can expose old releases through Git history. Removing a file from a later release cannot retract earlier downloads.

## Command-line fallback

From the full template directory, with Node 22+ installed, use the following commands after saving settings in your existing vault. No copying of your vault is needed.

```sh
npm run review -- "/absolute/path/to/your/vault"
python3 scripts/serve.py --review 8010
```

Open http://localhost:8010 and inspect the review. On Windows use `py` in place of `python3`. Stop the preview, then run `npm run approve:vault` to promote the reviewed result to **dist**. Use `npm test` for regression tests. The included packaging utility is for the clean demo source only.
