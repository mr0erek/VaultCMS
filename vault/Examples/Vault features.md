---
id: vault-features
title: Obsidian features in the browser
date: 2026-12-14
writeup: Vault
summary: Explore wikilinks, note embeds, diagrams, query views, guided canvases, and the note graph.
tags: [obsidian, canvas, graph, examples]
writeup_canvas: Canvases/Sample canvas.canvas
prerequisites:
  - "[[Markdown syntax]]"
  - "[[Code changes]]"
relationships:
  - note: "[[Markdown extensions]]"
    type: evidence
    why: The linked note contains the video, PDF, and CSV used to test media reading.
    heading: Links and embeds
---

## Links and embeds

Wikilinks can [[Markdown syntax#Equations and footnotes|open a specific heading]]. An embed transcludes the selected block.

Keep links to evidence next to the claim they support. ^evidence-principle

![[Project notebook#^review-check]]

Use `==text==` for an ==Obsidian highlight==. Comments surrounded by `%%` stay out of the reading view. %%This is a demo comment.%%

## Diagrams

```mermaid
flowchart LR
    A[Edit in Obsidian] --> B[Inspect candidate]
    B --> C[Approve build]
    C --> D[Publish static site]
```

## Properties and queries

The website can embed a supported `.base` table, list, or card view. This table reads the example notes from the current vault.

![[Workspace/Example catalog.base#Example catalog]]

A Dataview query can list the code examples using their note properties.

```dataview
TABLE summary AS "What it covers"
FROM "Examples"
WHERE writeup = "Code"
SORT file.name ASC
```

The browser supports a subset of Bases and Dataview queries. Open advanced formulas and DataviewJS in Obsidian with the applicable plugin.

## Guided Canvas and graph

Open the [[Canvases/Sample canvas.canvas|Sample canvas]] and choose **Start walkthrough**. The optional **Review the example diff** route animates the lower connection and opens the diff card. The main route leads to the project notebook. Choose **Return to main path** to revisit the junction. Open **View options** in the step toolbar and choose **Reference check failed** under **Scenario** to try the alternate outcome.

The note graph connects wikilinks and authored relationships. [Open this note’s Learning path](#graph/vault-features/path) to follow the prerequisites in order. Click a relationship in the graph to see why it was linked.

## Site controls

| Feature | Try it |
| --- | --- |
| Search | Press <kbd>Ctrl</kbd> or <kbd>Cmd</kbd> + <kbd>K</kbd> and search for `unified Git patch` to find the exact section. |
| Files | Browse folders and open the sample PDF, image, or CSV. |
| Examples | Filter the write-up archive by format, topic, or text. |
| Reader | Use the outline, linked evidence, backlinks, and Markdown download in a note. |
| Appearance | Change theme, fonts, reading width, and motion through **Reading settings**. |
| Canvas export | Export the board as JSON Canvas, an image, or Mermaid source. |
| Projects | Open the sample project and follow its related note or Canvas. |

[[Publishing guide|Publish a vault of your own]] when you are ready to replace the sample content.
