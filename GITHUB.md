# VaultCMS with GitHub

Two optional workflows use the same public document filters as Site Studio. They can run separately.

| Goal | Setup | What changes |
| --- | --- | --- |
| [Write in the GitHub web editor and build a site](#browser-only-publishing) | Personal repository, GitHub Actions and a pinned VaultCMS source revision | Downloadable static site, with a separate approval for GitHub Pages |
| [Exchange selected documents with VaultCMS](#private-document-exchange) | Running VaultCMS editor, private repository and a GitHub App | Reviewed text commits and manual imports. No publication. |

**Experimental, unreleased.** Both paths have local tests against simulated GitHub responses. The Actions template requires a GitHub-accessible revision containing `apps/api/src/githubSite.ts`. Earlier releases do not include it. Start with disposable sample content and verify the result before relying on either integration.

## Browser-only publishing

This path uses GitHub's editor and sign-in. You can create and update the site without a VPS, custom domain, local software, GitHub App, MongoDB or VaultCMS account. The private VaultCMS workspace and visual editors are available through the [server profiles](SELF-HOSTING.md). Use MFA on GitHub and protect recovery codes. Allow only the owner to write to this dedicated personal repository. Keep its workflows, Actions variables, deployment environment and default branch under your control.

**Choose visibility before creating any files.** A public repository exposes its branches, history, workflow runs and review artifacts. Use it only for material you have already approved for public source distribution. For a private repository, GitHub still holds the files and history. Never store secrets, private research, login links, database details, application configuration or backups here. Files uploaded to GitHub can remain in commits even after removal.

### Set up in GitHub

1. Create a separate personal repository with a README and the default branch `main`. Leave it private unless all source material can be public. Do not use a fork of your application or a repository with automatic deployments. In **Settings → Actions**, allow the pinned GitHub-owned actions used in the [template](ops/vaultcms-pages.yml).
2. Under **Settings → Secrets and variables → Actions → Variables**, create `VAULTCMS_REVISION` with the full 40-character commit SHA of a reviewed, publicly accessible VaultCMS revision containing the builder. The default source is `mr0erek/VaultCMS`; to use a trusted public fork, also set `VAULTCMS_SOURCE` to `owner/repository`. The build executes that code with access to the selected repository. Check the source, dependencies and workflow before changing the pin.
3. On `main`, choose **Add file → Create new file**. Copy [the workflow template](ops/vaultcms-pages.yml) into `.github/workflows/vaultcms-pages.yml`. Keep this exact filename. Add `website.json` at the root of `main`:

   ```json
   {
     "title": "Field notes",
     "theme": "system",
     "listed": ["Start.md"],
     "unlisted": [],
     "noindex": true
   }
   ```

4. From the branch selector, create `vaultcms-content` from `main`. On **that branch**, create `content/Start.md` with `# Welcome` and a paragraph. You can edit files directly in GitHub or use the private exchange below. Add each additional path to `listed` or `unlisted` in `website.json` on `main`, relative to `content/`. Use exact capitalization. No wildcard or automatic selection applies. Include at least one listed Markdown note.
5. For direct GitHub Pages publication, choose **Settings → Pages → Build and deployment → Source → GitHub Actions**. Use a dedicated site without another publisher. Restrict the `github-pages` environment to the default branch where supported. A project site normally gets `https://<owner>.github.io/<repository>/`. Check [Pages availability and limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) and [Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions) for your account. GitHub Free supports Pages from public repositories; private-repository Pages can require a paid plan. Leave Pages disabled to build a ZIP only.

### Review, publish and withdraw

1. On **Actions → VaultCMS browser publishing → Run workflow**, select the default branch, leave **Publish** unchecked and both text fields blank. A push alone cannot publish. The build reads the document branch as data, checks the explicit selection and generates the standalone reader. Only the site folder goes into the artifact.
2. Download the `vaultcms-…` artifact from the successful run. Review `site.json` as text, including paths, links, Canvas data and every unlisted entry. Everything in it will be accessible. `noindex` only requests exclusion from search engines. Check the full **package SHA-256** and **run ID** in the summary. The artifact name includes extra source information and differs from the package fingerprint. See [independent verification](SELF-HOSTING.md#static-zip).
3. To publish on GitHub Pages, start a **new** run within 15 minutes. Check **Publish**, enter that review run ID and all 64 fingerprint characters. The build checks the owner, current branch revisions, reader pin, recent workflow history, review artifact and rebuilt file fingerprint. The deployment job alone has Pages write permission. A failed attempt, changed revision or expired review calls for a fresh review. Do not use **Re-run jobs**. Keep the review and publish runs intact; duplicate detection depends on GitHub's recent run history.
4. Check the deployed address in a signed-out browser, including navigation and reload. For a different host, review the ZIP and manually upload the clean site to a static host such as [Cloudflare Pages Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/). Check the host's limits. No purchased domain is necessary.
5. For updates, edit the documents or selection and repeat the review. To restore content, revert the relevant document or selection changes and review again. [Unpublish in GitHub Pages settings](https://docs.github.com/en/pages/getting-started-with-github-pages/unpublishing-a-github-pages-site). Stop any pending deployment first. Withdraw other hosts independently. Removing a branch, disconnecting an App or unpublishing inside VaultCMS leaves other websites, Git history and cached copies alone.

The template supports personal accounts on GitHub.com. It uses a read-only job token during the build, requests one day of artifact retention and does not use a personal access token. The owner, default branch, GitHub account security and GitHub Actions are the trust boundary. Application sessions and MFA are separate. A repository administrator can change the workflow. The approval checks run before handing off the package to Pages; keep other writers and deployments disabled.

## Private document exchange

MongoDB remains authoritative for the editor. This is an optional, manual exchange of reviewed website text. Continue [backing up](SELF-HOSTING.md#backup-restore-and-upgrades) the database and media separately.

1. Create a dedicated **private**, non-fork repository with a default branch and a separate `vaultcms-content` branch. Leave `content/` absent until the first export, or populate it only with supported documents. No `.gitkeep` is needed. Disable automatic publishing, untrusted workflows and third-party integrations. Keep the repository private throughout its lifetime.
2. [Register a private GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app) with repository **Contents: Read and write** and the automatic metadata permission. No webhooks, account permissions, workflow permission or user authorization are required. Install it only on that repository. Protect the default branch against writes by the App. Permit ordinary commits to `vaultcms-content`. GitHub's Contents permission operates at repository scope.
3. Generate a dedicated RSA App key. Keep the PEM outside Git, vaults, build contexts, web roots and logs. Restrict access to the API service. Set all six server variables in a private environment or secret manager:

   | Setting | Value |
   | --- | --- |
   | `GH_SYNC_APP_ID` | Numeric App ID from the App settings |
   | `GH_SYNC_INSTALLATION_ID` | Numeric installation ID from the installation settings URL |
   | `GH_SYNC_REPOSITORY` | Exact `owner/repository` |
   | `GH_SYNC_REPOSITORY_ID` | Numeric repository ID from the authenticated GitHub repository API |
   | `GH_SYNC_VAULT_ID` | Second 24-character value in the private editor's `#/vault/<workspace>/<vault>` route |
   | `GH_SYNC_PRIVATE_KEY_FILE` | Absolute path to the private PEM file |

4. Restart the API. With Compose, include `-f docker-compose.yml -f ops/github.compose.yml` on Compose commands and set the key file to its absolute **host** path. The overlay mounts it at `/run/secrets/github_app`. Give only the service user read access; check file ownership on the host. Preserve existing profile and override options. Neither the browser nor the Actions workflow needs this key.
5. In **Site Studio**, select the documents and **Preview website → ZIP, Cloudflare & GitHub → GitHub · private documents → Compare with GitHub**. Review every addition and replacement. Confirm replacements explicitly, then **Approve GitHub commit**. Omitted files remain on GitHub, including old paths after a rename. GitHub retains earlier versions. The approval is single-use, expires in 15 minutes and is bound to the current session, vault revision, repository, branch revision and compared files. If the response is lost, compare again to check the branch before another attempt.
6. If you also use the Actions template, expand **Selected paths for GitHub Actions** during comparison. Copy the suggested `website.json`, review the paths and replace the example title before saving it on the default branch. The suggestion keeps unlisted paths separate and excludes other files already in GitHub. The App never writes the manifest.
7. To bring files back, use **Import files → Compare GitHub files** in Explorer. Every file starts skipped. Review the source and select **Add**, **Keep both** or **Replace**. Replacement overwrites local frontmatter and plugin data. Use **Keep both** to preserve them. Review in Studio before publishing changes. Nothing polls GitHub in the background.

The API requests short-lived, repository-scoped installation tokens for reads and writes separately, attempts early revocation, and submits one conditional commit for all changes. To disconnect, suspend or uninstall the App, revoke its key, remove all six settings and restart. If a key was exposed, revoke it immediately and review access, repository history and outstanding installation tokens.

## Document limits

Use only regular UTF-8 `.md`, `.markdown`, `.canvas` and `.base` files under `content/`. Hidden paths, underscore-prefixed segments, session exports, symlinks, executables, ambiguous paths and unsupported files can block the entire comparison or build. The folder is limited to 3 MiB before parsing, 300 Markdown files (2 MiB serialized) and 50 Canvas/Base files (512 KiB serialized). Individual documents are limited to 256K characters; Canvas/Base files also have a 256 KiB limit.

The Studio export removes frontmatter and filters Canvas and Base data. Text, links and approved file references can still contain confidential information. Review them before committing. Attachments, editing history, vault settings and visibility flags are excluded. For Actions, recreate unlisted selections explicitly. Selected Canvas references must resolve within the selected text files. Binary attachments, origin-specific RSS, a sitemap and Studio layout settings require a different publishing path.
