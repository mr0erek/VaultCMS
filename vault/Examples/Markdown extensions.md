---
id: markdown-extensions
title: Callouts and media
date: 2026-12-14
writeup: Markdown
summary: Try the five Fuwari-style admonitions, GitHub cards, video embeds, and vault attachments.
tags: [media, markdown, examples]
prerequisites:
  - "[[Markdown syntax]]"
---

## Admonitions

Use `:::note`, `:::tip`, `:::important`, `:::warning`, or `:::caution`. Add a custom title in brackets after the type.

:::note[Read the source]
Each example is an Obsidian Markdown file. Use **Download Markdown** to inspect the source.
:::

:::tip
Add a summary and tags to make the note easier to find.
:::

:::important
Give a shareable heading a clear, stable name.
:::

:::warning
An ordinary vault attachment can appear in Files even when you have yet to link it.
:::

:::caution
Review the generated file list before publishing a vault that contains private material.
:::

> [!NOTE] GitHub alert syntax
> The bracket syntax also works in Obsidian callouts.

> [!TIP]- A folded Obsidian callout
> Use `-` after the type to start collapsed, or `+` to start expanded.

## Repository card

`::github{repo="obsidianmd/jsoncanvas"}` links to the repository. Select **Load details** to fetch its current public metadata.

::github{repo="obsidianmd/jsoncanvas"}

## YouTube and Bilibili

Paste a provider’s embed iframe, or use a video URL. A reader chooses when to load the player. The original link is available on each card.

<iframe src="https://www.youtube.com/embed/aqz-KE-bpKQ" title="Big Buck Bunny"></iframe>

<iframe src="https://player.bilibili.com/player.html?bvid=BV1fK4y1s7Qf&amp;p=1" title="Bilibili example"></iframe>

## Local files

Embed a PDF with Obsidian syntax and include a page number if needed.

![[Media/Release checklist.pdf#page=1]]

Open [[Media/Sample progress.csv|the source data]] in Files. A regular website link stays readable as an Obsidian embed card.

![[https://jsoncanvas.org/|JSON Canvas specification]]

Fuwari’s [extended syntax](https://fuwari.vercel.app/posts/markdown-extended/) and [video examples](https://fuwari.vercel.app/posts/video/) describe the upstream conventions.
