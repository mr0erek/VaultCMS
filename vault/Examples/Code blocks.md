---
id: code-blocks
title: Code blocks
date: 2026-12-14
writeup: Code
summary: Compare syntax highlighting, editor and terminal frames, ANSI output, wrapping, folds, and line numbers.
tags: [code, markdown, examples]
prerequisites:
  - "[[Markdown syntax]]"
---

## Syntax and editor titles

Set `title` in the opening fence. A filename comment also supplies the title when the fence leaves it out.

```ts title="lib/reading-time.ts"
export function readingMinutes(words: number): number {
  return Math.max(1, Math.ceil(words / 220));
}
```

```html
<!-- examples/card.html -->
<article aria-label="Example note">Read the source</article>
```

## Terminal and frame overrides

```sh
npm run review
```

```powershell title="Windows preview"
py scripts/serve.py --review 8010
```

```sh frame="none"
npm run build
```

```powershell frame="code" title="Profile.ps1"
function Open-VaultPreview { py scripts/serve.py }
```

## ANSI colors and styles

An `ansi` fence renders terminal output with basic colors, indexed colors, RGB, and styles.

```ansi title="Release review"
[32m✓ No broken references[0m
[38;5;75mIndexed blue[0m and [38;2;100;190;155mRGB green[0m
[1mBold[0m · [2mDim[0m · [3mItalic[0m · [4mUnderline[0m
```

## Wrap and indentation

```js title="Keep wrapped indentation" wrap
const description = {
  text: 'A long description wraps under the indentation of its original line so a reader can follow the structure on a narrow screen.'
};
```

```js title="Wrap without indentation" wrap preserveIndent=false
const description = {
  text: 'The continuation of this long string starts at the left of the code text, while the first line keeps its original indentation.'
};
```

```text title="Scroll a long line" wrap=false
draft/path/with/a/long/filename/that/you/may/prefer/to/scroll/horizontally/when/copying/from/the/example/vault/documentation.md
```

## Fold ranges and number lines

Use `collapse={1-2,6-7}` for multiple folds. `showLineNumbers` turns numbering on, and `startLineNumber=40` sets the displayed start. Markers and folds still count from the first line in the fence.

```js title="publish.js" collapse={1-2,6-7} showLineNumbers startLineNumber=40
const drafts = 2;
const ready = 4;

const result = { drafts, ready };
console.log(result.ready);

export { result };
```

```js title="No line numbers" showLineNumbers hideLineNumbers
const ready = 4;
```

The copy button includes folded code. See [[Code changes]] for line, text, and diff markers.
