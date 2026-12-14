---
id: publishing-guide
title: Publishing guide
published: 2026-12-14
writeup: Guide
description: Open the sample vault, customize your site, and review a static release before deploying it.
tags: [publishing, obsidian, setup]
---

## Open your own vault

Install **Vault Site Studio** by copying the complete `vault-site-settings` plugin folder to your existing vault’s `.obsidian/plugins/` directory. Enable it under **Settings → Community plugins**. The full template includes the plugin in its demo vault. Keep your existing Obsidian configuration.

Run **Open Vault Site Studio** from the command palette. Inside the demo, `_bases/Home.base` remains the authoring dashboard. The Studio homepage settings control what readers see.

## Choose content and navigation

1. In **Content**, publish a folder. New files inherit that choice. Use a more specific private rule to exclude a file or subfolder.
2. In **Navigation**, use **Automatic** to follow the vault. **Hybrid** also lets you add links, tags, groups and selected folders. Use **Directory labels** to give a folder a shorter name on the website.
3. In **Homepage**, choose a note or Canvas, or arrange sections in **Custom**. A root `Home.md` is used automatically when it is published.
4. Choose the logo, favicon and cover under **Images**. Use **Appearance** to set fonts, colors and the default theme. The website’s reading preferences stay in each visitor’s browser.
5. Save settings and choose **Preview & publish → Build preview**. Try the phone layout. Review every file, resolve missing links and export to Downloads. Upload only the contents of the resulting `dist` folder.

> [!warning] Check what is public
> Unlisted content is accessible in the published site data. Hiding items only changes navigation. Keep sensitive files private, including attachments, and check the text and properties of every public note.

## Explore the published notes

Use **/** to search by heading or file, or browse **Notes** by tag and folder. Select the bookmark beside a note to save it in this browser. The outline follows the section you are reading. Press **Alt + F** for focus mode and **Esc** to return.

On the overview, hover or keyboard-focus a recent note to highlight its links. In **Graph view**, select a connection to see its source. Try the two routes in the [[Canvases/Sample canvas.canvas|Publishing workflow]] walkthrough and follow the lower route to [[Code changes|the diff example]].

## Optional command-line review

From the full template directory with Node 22+ and Python installed, run these commands for the bundled example.

```sh
npm run review
python3 scripts/serve.py --review 8010
```

The review lists added, changed, removed, and excluded files. It reports broken wikilinks, invalid walkthrough references, and missing headings. Keep private files in `_private/`, and set `draft: true` or `publish: false` on unpublished notes. Check ordinary unlinked attachments in the candidate file list.

## Approve and host

```sh
npm run approve:vault
```

The approved static files are in `dist/`. Configure a Git-based host to run `npm run build` and serve `dist/`, or upload the approved directory to a static host. For a personal vault, Studio can commit just the reviewed output to a dedicated GitHub branch. Connect hosting separately.

## Format compatibility

The examples cover the Markdown and code features shown in Fuwari’s public demos. Fuwari uses Astro and Expressive Code. This template renders compatible fence notation in its own Obsidian reader. Video embeds use click-to-load YouTube and Bilibili players, and repository metadata loads on demand. Use Unicode for typographic punctuation and pipe tables for GFM tables. For an exact view of supplied code and patch whitespace, use **Download Markdown**.

Fuwari’s `published`, `description`, and `category` work as fallbacks for `date`, `summary`, and `writeup`. For a per-note cover, embed the image at the top of the Markdown body.

Start with [[Markdown syntax]], [[Markdown extensions|Callouts and media]], [[Code blocks]], [[Code changes]], or [[Vault features]].
