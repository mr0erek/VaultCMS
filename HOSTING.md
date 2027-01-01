# Hosting VaultCMS

| Goal | What to use | What you need |
| --- | --- | --- |
| Publish a website on a provider address | [Reviewed ZIP](#publish-a-static-site) | A browser editor you can already access and a static hosting account |
| Publish text from GitHub in the browser | [Manual Actions workflow and GitHub Pages](GITHUB.md#browser-only-publishing) | GitHub, a supported repository and the published builder revision |
| Edit a private vault on managed infrastructure | [Private editor](#run-a-private-editor) | Managed Node compute, verified MongoDB TLS, operator access and a private route from a trusted HTTPS proxy |
| Run the editor on your own machine | [Local setup](apps/README.md#run-locally) or [self-hosting](SELF-HOSTING.md) | Node and MongoDB, or a server with Compose |

The managed templates and ZIP formats are experimental. Tests use disposable local data. Confirm provider settings with a disposable site before putting private data or a production domain on a service. Provider plans, usage limits, data retention and billing can change.

## Publish a static site

1. In Site Studio, select the documents and attachments to share. Open **Preview website → Static sites & exports**. Pick a ZIP format, then **Review package**.
2. Inspect **Exact public content**, **Hosting configuration** when present, and **Files and checksums**. Anyone with access to the site can download `site.json`, including unlisted pages. Check for private text, filenames, link targets and metadata. Save the SHA-256 fingerprint.
3. Choose **Approve & download ZIP**. This creates a local copy. VaultCMS sends nothing to the hosting provider. Approval expires after 15 minutes; changes to the draft, destination or files require another review.
4. Extract into an empty directory. [Verify the fingerprint](SELF-HOSTING.md#static-zip) on the entire extracted tree before adding any files. Each ZIP is limited to 256 MiB uncompressed. Provider limits may be smaller. ZIPs use fragment navigation and omit RSS and sitemaps.
5. Deploy only the reviewed package. Keep the editor source, vault, credentials, private repository and operator templates out of the site project. Disable unrelated build scripts, automatic publishing, previews, analytics and inherited secrets.

### Netlify

Choose **Netlify · ZIP**. In [Netlify Drop](https://app.netlify.com/drop), upload the extracted folder containing `index.html`, `_headers` and `site.json`. The provider supplies a `netlify.app` HTTPS address. For subsequent releases, use the manual deploy area of the **same** site with a fresh extracted folder. Check the response headers after deployment.

### Vercel

Choose **Vercel · ZIP**. Import a new, dedicated repository containing just `vercel.json` and `public/`, or deploy that project directory with the [Vercel CLI](https://vercel.com/docs/cli/deploy). Keep the project root at the level of `vercel.json`, choose **Other** for the framework and leave build and install commands empty. The reviewed configuration selects `public/` as the output. Check the project's `vercel.app` address. A preview URL can expose the same files as production. Check [Hobby plan eligibility](https://vercel.com/docs/plans/hobby) before choosing it.

### Render Static Site

Choose **Render Static Site · ZIP**. Create a clean site-only repository containing the downloaded `render.yaml` and `public/`. In a dedicated workspace with no existing `vaultcms-reader` service, create a [Blueprint](https://render.com/docs/infrastructure-as-code) from the reviewed commit. Confirm that the plan creates one **static** site, runs `true` and publishes only `./public`. The config uses JSON syntax, valid in YAML. It disables previews and automatic deploys. Disable automatic Blueprint sync as well. For updates, review the exact commit before manually deploying it. Check the `onrender.com` address.

### Check, replace or remove a site

Open the provider address in a signed-out browser. Check the homepage, a nested note, a Canvas image if included, reload and a missing path. Verify `Cache-Control: no-store`, `Referrer-Policy: no-referrer` and `X-Content-Type-Options: nosniff`. Verify that removed attachments no longer resolve. Replacing a ZIP requires a complete new deployment: copying over an old folder can retain deleted files.

**Remove each copy at the provider.** Check previous deployment URLs, previews, aliases, caches, repositories and their histories too. Dashboard history and withdrawal controls apply to [connected Cloudflare sites](SELF-HOSTING.md#independent-publishing). VaultCMS cannot withdraw a downloaded copy or recall a visitor's files.

## Run a private editor

The [Render](ops/managed/render.yaml) and [Railway](ops/managed/railway.ts) examples define **one private application service**. Neither provisions the database, gateway, tunnel, DNS, TLS certificates, scanner or storage. Render private compute is billed. Check Railway usage costs before applying a plan. These setups require operator access and may incur charges even when only one person uses the editor.

### Privacy boundary

[Railway](https://docs.railway.com/observability/logs) and [Render](https://render.com/docs/logging) document public HTTP request logs. The private address reaches the first TLS terminator, and uploads can include private filenames in query strings. Keep the editor off public provider ingress. A rejected request may already have been logged upstream.

```text
Browser → HTTPS → trusted proxy → private encrypted tunnel → private service :3001
                                                            ├─ verified TLS → MongoDB
                                                            └─ loopback only :3002 (health, ready)
```

Use a private network or VPN for owner access. A tunnel connector inside the provider network can forward raw TCP between the proxy and the service. Restrict the connector to this one service and port. Protect the entire path, including the connector's final hop; use an encrypted private network or terminate the tunnel beside the service. The application listener speaks HTTP. Never forward it directly over the internet. Keep all untrusted workloads out of this network. Disable HTTP logging, request sampling and tracing on every hop. Infrastructure operators can still access their machines and network metadata.

If you cannot establish this route, use a different editor host. Provider-generated public addresses for the ZIPs above work independently of the editor's DNS names.

### Prepare the service

1. Build the repository's [Dockerfile](Dockerfile) from a reviewed clean revision on a trusted builder. Keep secrets out of builds. Store the image in a registry accessible to your service and replace the inert example reference with its immutable `@sha256:` digest in a separate operator project. Keep registry credentials in the provider settings. Never commit resolved runtime configuration, infrastructure state or plan output.
2. Provision a dedicated empty MongoDB database, restricted network access and a database-scoped user. Set `MONGODB_URI` with verified TLS (`mongodb+srv` or explicit `tls=true`) and `MONGODB_DATABASE`. Use the service secret store. Set `APP_ORIGIN` and `PUBLIC_ORIGIN` to distinct HTTPS origins without paths. The proxy example uses standard port 443.
3. Generate **four independent secrets**, each 32 random bytes encoded as 64 lowercase hex characters. Set `SESSION_SECRET`, `MFA_KEY`, `ADMIN_INGRESS_KEY` and `PUBLIC_INGRESS_KEY`. Back up the MFA key securely. Give the proxy only the two ingress keys. Keep the template's `NODE_ENV=production`, `INSTALL_PROFILE=cloud`, `TRUST_PROXY_HOPS=1` and provider-specific `MANAGED_HOST`. Start with uploads disabled. See [storage and scanning](SELF-HOSTING.md#cloud-profile) before enabling S3 or R2.
4. Before starting the editor, choose [temporary browser enrollment](SELF-HOSTING.md#browser-owner-setup) on the secured private route or run `node api/dist/admin.js create-admin` from `/srv/apps` in the same image with the service environment in a private, unrecorded interactive terminal. This can be a separate trusted machine with restricted access to the database. Save the private address and recovery codes offline. For existing users, stop and follow [migration](SELF-HOSTING.md#existing-installations). Never put an owner command in a build or deployment hook.
5. Provide private writable temporary space for staging. Monitor memory and disk before exporting large sites. Limit deployment to one replica. Use a maintenance window for upgrades and rehearse [restoring a backup](SELF-HOSTING.md#backup-restore-and-upgrades).

To move an owner's content from another installation, follow [portable recovery](BACKUPS.md#4-rehearse-on-an-isolated-target) after enrollment and **before the first login**. Leave external publishing disconnected and allow private scratch space for the encrypted archive and largest attachment.

### Render private service

Copy the managed `render.yaml` to an operator repository. Select that Blueprint and review the image, region, price and service type **Private Service** (`pserv`). Supply the eight `sync: false` values above when prompted. Keep preview environments disabled. Use the [private service address](https://render.com/docs/private-services) on port 3001 from the connector in the same private network. A web service or public hostname fails the managed configuration checks.

### Railway private service

Use an isolated project and environment. Copy `railway.ts` to `.railway/railway.ts` in a clean operator directory. Install the [Railway IaC SDK](https://docs.railway.com/infrastructure-as-code) there (`npm install --save-exact railway@3.26.0`) and use the current Railway CLI. Run `railway config plan` privately. Confirm one image service, one replica, no public domains, no TCP proxy and no removal of operator variables. Apply only after reviewing the plan. Do not print resolved values or use `--show-values`.

Set the eight runtime values above in the service variables; the template leaves them under operator control. If the initial deployment starts before the secrets exist, it fails closed. Redeploy once configured. Use the [private DNS name](https://docs.railway.com/networking/private-networking) on port 3001 from the same environment. Keep `HOST=::` for IPv6. Avoid legacy `railway.json`/`railway.toml` on this service.

### Connect and verify the proxy

The [Nginx example](ops/managed/proxy.conf) assumes a dedicated instance, valid certificates and a loopback tunnel at `127.0.0.1:13001`. Replace all occurrences of both sample names. Reject unknown SNI and Host, block plaintext HTTP, and restrict the editor host to trusted clients. Install two operator-only files outside the repository:

| File | Contents (replace the placeholder privately) |
| --- | --- |
| `/run/vaultcms/admin-header.conf` | `proxy_set_header X-VaultCMS-Ingress <ADMIN_INGRESS_KEY>;` |
| `/run/vaultcms/public-header.conf` | `proxy_set_header X-VaultCMS-Ingress <PUBLIC_INGRESS_KEY>;` |

Validate privately with `nginx -t`. Avoid `nginx -T`, which prints included secrets. The proxy must overwrite client forwarding headers, supply exactly one client IP and set `X-Forwarded-Proto: https`. Never send these keys to a browser. Rotate a compromised ingress key at the service and proxy together.

Before using the real owner URL, send a harmless test path and query, including an error response. Check provider, proxy, tunnel, application and monitoring logs for the test values. Stop if any are recorded. From inside the service, check `http://127.0.0.1:3002/ready` and `/health`; both should return 200. Neither belongs on an external HTTP health check. Verify anonymous `/`, `/admin` and `/login` return 404, the public host rejects private APIs, and a direct request to the application without the matching proxy key returns an empty 404. Finally, verify MFA, sign-out and a private draft using a disposable installation before trusting the setup.
