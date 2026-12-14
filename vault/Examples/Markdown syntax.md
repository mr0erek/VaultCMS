---
id: markdown-syntax
title: Markdown syntax
date: 2026-12-14
writeup: Markdown
summary: See how headings, lists, links, images, tables, footnotes, and math render.
tags: [markdown, examples]
---

## Headings and text

Use a blank line to start a paragraph. Combine **bold**, *italics*, ***both***, ~~strikethrough~~, and `inline code`. Write Unicode directly, including →, an em dash —, and an ellipsis … .

### Lists and tasks

1. Draft a note.
2. Add evidence.
   - Link a source.
   - Include a useful image.

- [x] Check headings and links.
- [ ] Review the publication build.

> A block quote can span multiple lines.
>
> Add a blank quote line to separate paragraphs.

---

## Links, images, and tables

[Link to a heading](#equations-and-footnotes), open [[Code blocks|another note]], or visit the [Markdown guide](https://www.markdownguide.org/).

![Bar chart showing 2 notes drafted, 3 reviewed, and 4 ready in a sample vault](../Media/sample-progress.png)

| Stage | Notes | Owner action |
| --- | ---: | --- |
| Draft | 2 | Write and link |
| Review | 3 | Check the evidence |
| Ready | 4 | Approve the build |

The chart and table use illustrative data.

## Equations and footnotes

The review rate is $r = n_{\mathrm{reviewed}} / n_{\mathrm{total}}$. A displayed equation uses double dollar signs.[^rate]

$$
r = \frac{3}{2 + 3 + 4} = \frac{1}{3}
$$

[^rate]: This rate uses the count in the Review row and the sum of all three rows.

Use <kbd>Ctrl</kbd> + <kbd>K</kbd> to open search. Inline HTML also supports H<sub>2</sub>O and x<sup>2</sup>.

<dl>
<dt>Vault</dt><dd>The directory that holds the original notes and attachments.</dd>
<dt>Candidate</dt><dd>The generated files waiting for release review.</dd>
</dl>

Use a Markdown line break or `<br>` to put separate lines inside one paragraph.<br>
The same paragraph continues on this line.

## Indented and fenced code

An indented block preserves whitespace.

    vault/
      Examples/
      Canvases/
      Media/

A fenced block can name a language.

```js title="progress.js"
const notes = { draft: 2, review: 3, ready: 4 };
const total = Object.values(notes).reduce((sum, count) => sum + count, 0);
```
