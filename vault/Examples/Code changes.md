---
id: code-changes
title: Code changes and diffs
date: 2026-12-14
writeup: Code
summary: Compare before and after, unified Git patches, full-line markers, labels, and inline highlights.
tags: [diff, code, markdown, examples]
writeup_canvas: Canvases/Sample canvas.canvas
prerequisites:
  - note: "[[Code blocks]]"
    why: A regular code fence can carry file names, wrapping, and language metadata.
    heading: Before and after
---

## Before and after

The save label used to say **Saved** for every note. The revised code names the result of the save.

```js title="status.js · before"
function saveLabel(isDraft) {
  return 'Saved';
}
```

```js title="status.js · after"
function saveLabel(isDraft) {
  return isDraft ? 'Draft saved' : 'Changes saved';
}
```

The combined diff uses a `diff` fence and `lang="js"` to retain JavaScript syntax colors.

```diff lang="js" title="status.js · changes"
  function saveLabel(isDraft) {
-   return 'Saved';
+   return isDraft ? 'Draft saved' : 'Changes saved';
  }
```

## Plain and aligned diffs

You can put the marker directly before the text, or add one space after it and indent the context lines by two spaces.

```diff
-Status: Saved
+Status: Draft saved
Draft mode is active.
```

```diff
- Status: Saved
+ Status: Draft saved
  Draft mode is active.
```

## Unified Git patch

File headers and the hunk line retain their original text. The added and removed content lines use change colors.

```diff title="status.patch" wrap=false
diff --git a/status.js b/status.js
--- a/status.js
+++ b/status.js
@@ -1,3 +1,3 @@
 function saveLabel(isDraft) {
-  return 'Saved';
+  return isDraft ? 'Draft saved' : 'Changes saved';
 }
```

## Line ranges and labels

`{1,5-6}` highlights a line and a range. Use `del={2}` and `ins={3-4}` for changes without diff prefixes.

```js title="Numbered markers" showLineNumbers {1,5-6} del={2} ins={3-4}
function status(isDraft) {
  return 'Saved';
  if (isDraft) return 'Draft saved';
  return 'Changes saved';
}
const hasReview = true;
```

Labels identify groups of lines. Put each quoted label before its line or range.

```yaml title="Site defaults" mark={"Profile":1} del={"Old title":2} ins={"New title":3,"Navigation":4-6}
profile:
  title: Draft site
  title: Vault Library
  pages:
    - notes
    - canvas
```

## Inline text and regex

Quoted text marks every matching phrase. Use `ins` and `del` around strings to highlight part of a line.

```js title="Exact text markers" "ready" ins="Draft saved" del="Saved for later"
const ready = ['ready', 'ready'];
const previous = 'Saved for later';
const current = 'Draft saved';
```

Regex markers can select alternatives, capture groups, and escaped slashes.

```text title="Regex markers" /re(ad|view)y?/ /Examples\/Code changes\.md/ ins=/\bapproved\b/ del=/\bwaiting\b/
Review Examples/Code changes.md when its state goes from waiting to approved.
Files are ready for review.
```

Use `useDiffSyntax` to opt a regular language fence into prefix-based marking.

```yaml title="Diff markers in YAML" useDiffSyntax
  profile:
-   title: Draft site
+   title: Vault Library
```

The [Fuwari code demo](https://fuwari.vercel.app/posts/expressive-code/) and [Expressive Code marker reference](https://expressive-code.com/key-features/text-markers/) cover the original fence syntax.
