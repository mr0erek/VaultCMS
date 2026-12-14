---
id: publishing-guide
title: Publishing guide
published: 2026-12-14
writeup: Guide
description: Open the sample vault, customize your site, and review a static release before deploying it.
tags: [publishing, obsidian, setup]
---

## Open the vault

Extract the source ZIP. Use **Open folder as vault** in Obsidian and select `vault/`. Open `_bases/Home.base` for the authoring dashboard. Use a template from `_templates/` to start a draft. The bundled Vault CMS configuration includes the dashboard and Git workflow.

## Customize and preview

Edit `_Site.md` in Source mode to change the title, profile, navigation, default theme, and project entries. Store your notes, attachments, and `.canvas` boards in regular folders with stable paths.

In the site header, open **Reading settings** to try Alpine dusk, Daylight, Synthwave, or another palette. Adjust fonts, reading width and colors, then choose **Apply settings**. Those changes stay in this browser. **Export theme** creates a reusable JSON file.

To set defaults for everyone, edit the existing properties in `_Site.md`. This example keeps the four demo sections and changes the default colors. Merge the following keys into the existing properties to keep your site title, links and project entries.

```yaml title="_Site.md" {5}
profile:
  home: [notes, graph, canvas, diff]
  hero: assets/alpine-dusk.webp
appearance:
  theme: daylight
  size: 17
  lineHeight: 1.72
  width: 74
```

For a custom banner, put a local image in `dist/assets/` and change `profile.hero` to its path relative to `dist/`. Set it to an empty string to remove the banner image. Rebuild after changing the vault settings.

Install Node.js 22 or newer. From the project root, build and serve the site.

```sh
npm run build
python3 scripts/serve.py
```

Open `http://localhost:8000`. On Windows use `py scripts/serve.py`.

## Explore the published notes

Use **/** to search by heading or file, or browse **Notes** by tag and folder. Select the bookmark beside a note to save it in this browser. The outline follows the section you are reading. Press **Alt + F** for focus mode and **Esc** to return.

On the overview, hover or keyboard-focus a recent note to highlight its links. In **Graph view**, select a connection to see its source. Try the two routes in the [[Canvases/Sample canvas.canvas|Publishing workflow]] walkthrough and follow the lower route to [[Code changes|the diff example]].

## Review what will publish

```sh
npm run review
python3 scripts/serve.py --review 8010
```

The review lists added, changed, removed, and excluded files. It reports broken wikilinks, invalid walkthrough references, and missing headings. Keep private files in `_private/`, and set `draft: true` or `publish: false` on unpublished notes. Check ordinary unlinked attachments in the candidate file list.

## Approve and host

```sh
npm run approve:vault
```

The approved static files are in `dist/`. Configure a Git-based host to run `npm run build` and serve `dist/`, or upload the approved directory to a static host. Manage edits in Obsidian and commit from the project checkout.

## Format compatibility

The examples cover the Markdown and code features shown in Fuwari’s public demos. Fuwari uses Astro and Expressive Code. This template renders compatible fence notation in its own Obsidian reader. Video embeds use click-to-load YouTube and Bilibili players, and repository metadata loads on demand. Use Unicode for typographic punctuation and pipe tables for GFM tables. For an exact view of supplied code and patch whitespace, use **Download Markdown**.

Fuwari’s `published`, `description`, and `category` work as fallbacks for `date`, `summary`, and `writeup`. For a per-note cover, embed the image at the top of the Markdown body.

Start with [[Markdown syntax]], [[Markdown extensions|Callouts and media]], [[Code blocks]], [[Code changes]], or [[Vault features]].
