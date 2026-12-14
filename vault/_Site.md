---
profile:
  title: Vault Template
  name: Vault Template
  role: Obsidian publishing
  tagline: ''
  headline: Knowledge Vault
  headlineAccent: ''
  intro: A collection of linked notes, code examples, and interactive canvases built with Obsidian.
  bio: A reusable static site for Obsidian notes, projects, and canvases. Open the Publishing guide in Examples for the authoring and release workflow.
  description: An open-source Obsidian site template with Markdown, code, and Canvas examples.
  logo: ''
  favicon: assets/fold.svg
  hero: assets/alpine-dusk.webp
  location: ''
  credit: ''
  links: []
  pages:
    - notes
    - canvas
    - graph
    - writeups
    - projects
    - about
  home:
    - notes
    - graph
    - canvas
    - diff
studio:
  version: 1
  visibility:
    - {path: Examples, state: published}
    - {path: Workspace, state: published}
    - {path: Canvases, state: published}
    - {path: Media, state: published}
  mode: hybrid
  nav:
    - {kind: page, target: portfolio, label: Home}
    - {kind: page, target: notes}
    - {kind: page, target: canvas}
    - {kind: page, target: graph}
    - {kind: page, target: files}
    - {kind: page, target: bookmarks}
    - {kind: tree, label: Vault folders}
    - {kind: group, label: Explore}
    - {kind: page, target: writeups, label: Example library}
    - {kind: page, target: projects}
    - {kind: page, target: about}
  aliases:
    - {path: Workspace, label: Guides}
  home: custom
  featured: Canvases/Sample canvas.canvas
  sections:
    - {kind: hero}
    - {kind: notes}
    - {kind: graph}
    - {kind: canvas}
    - {kind: diff}
  tags: true
appearance:
  theme: dusk
  size: 17
  width: 74
  lineHeight: 1.72
projects:
  - id: sample-project
    title: A vault release
    type: Publishing workflow
    status: Worked example
    summary: A project entry that connects its design notes, review checklist, and Canvas walkthrough.
    tags:
      - demo
    image: ''
    note: project-notebook
    board: sample-canvas
    links: []
    sections:
      - - Objective
        - Explain what you wanted to build and who it serves.
      - - Approach
        - Describe a decision you made and the reasoning behind it.
      - - Outcome
        - Add evidence, a screenshot, or a description of the result.
canvases:
  Canvases/Sample canvas.canvas:
    id: sample-canvas
    title: Publishing workflow
    summary: Open the project notebook or pause to review an example code change.
    lesson:
      boundaries: [review-boundary]
      evidenceCards: [code-change]
      scenarios:
        - id: failed-review
          title: Reference check failed
          step: project
          edge: start-project
          description: A broken note link appears in the review. Fix the source link and regenerate the candidate before approving the release.
    walkthrough:
      - id: vault
        node: start
        title: Find your way around
        description: Open the starter note for a tour of the vault folders and publishing workflow.
        branches:
          - step: example-diff
            label: Review the example diff
        evidence:
          - label: Getting started
            file: Workspace/Getting started.md
      - id: project
        node: project
        title: Document your project
        description: Use the notebook to collect your project context, notes, and evidence.
        trace:
          edge: start-project
          caption: Continue from the starter note to the project notebook.
        check:
          question: Where should you fix a broken link reported during review?
          answer: Correct the link in the vault’s Markdown source and run the review again.
        evidence:
          - label: Project notebook
            file: Workspace/Project notebook.md
      - id: example-diff
        node: code-change
        title: See the code change
        description: Compare the before and after snippets, then use the highlighted diff to see which lines changed.
        trace:
          edge: start-example
          caption: The starter card links to a before-and-after code example.
        evidence:
          - label: Open the complete example
            file: Examples/Code changes.md
---
# Website settings

Use **Vault Site Studio** from the command palette to choose content, arrange navigation, configure the homepage and preview a release.
