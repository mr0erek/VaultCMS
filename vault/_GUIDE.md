# Work in Obsidian

Open [[_bases/Home.base|the vault dashboard]] (Ctrl/Cmd + M). It lists notes, write-ups, drafts, Canvas boards, and media. Open Canvas, the graph, and PDFs directly in Obsidian. Use the [[_templates/Note|note template]] to start a draft.

Open [[Publishing guide]] for setup, or read the source of [[Markdown syntax]], [[Code blocks]], and [[Code changes]] to reuse an example.

## Write-ups

Create a note in `Write-ups/`, then use **Templates: Insert template** and pick a `Write-up - …` template. Fill out `summary` and `tags` to help readers find it. The `writeup` text property sets its format in the dashboard and on the site. Add `writeup_canvas` with a vault-relative `.canvas` path to link a board on its website card. Keep `draft: true` until you are ready for Publish Review.

## Vault and publishing

- Keep publishable Markdown, Canvas boards, Bases, and media in regular folders in this vault. Set a note’s `draft` property to `true` or `publish` to `false` to keep the note out of the website.
- Store private boards, notes, and their attachments in an `_private/` folder. The build skips it, along with other files and folders whose names start with `_` or `.`. Unreferenced attachments in regular folders can be published.
- Write `[[Note|Label]]` for a link, `![[Board.canvas]]` for a board, or `![[Guide.pdf#page=2]]` for a PDF preview.
- Edit [[_Site|website settings]] in Source mode to change the profile, theme, project entries, or canvas descriptions.
- Review changes in Git, then run **Git: Commit-and-sync** (Ctrl/Cmd + Shift + S) after configuring the project’s remote and hosting build. The static build command is `npm run build` from the repository root.

The project README covers setup, the hosting build, and recovery from the old browser workspace.
