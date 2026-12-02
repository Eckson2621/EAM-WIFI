## Deploy to Cloudflare Workers

The production Worker is named `wifi` and is configured by `wrangler.toml`.

### Controlled production deployment

Production deployment is deliberately manual. The GitHub Actions workflow in `.github/workflows/deploy.yml` runs only when an authorized user starts **Actions → Deploy WIFI to Cloudflare Workers** on the `main` branch and enters the exact confirmation word `DEPLOY`. It runs tests and a Wrangler dry-run before publishing the Worker. A normal push or pull request does not deploy production.

The workflow reads:
- `WIFI_BUILD_TOKEN`: a GitHub Actions secret containing a Cloudflare API token with permission to edit Workers in the EAM VENTURES Cloudflare account.
- The Cloudflare account ID is already defined in the workflow; do not create a duplicate account-ID secret.

Do not paste API tokens into chat, source files, commits, screenshots or support messages. A successful dry-run is not proof of a live deployment; the deployment job itself must complete successfully.

### Cloudflare Workers Builds (separate integration)

Cloudflare's **Workers Builds** Git integration has its own settings under the Worker dashboard's **Settings → Build**. These settings are separate from GitHub Actions secrets and from `wrangler.toml`:
- Repository: `Eckson2621/EAM-WIFI`
- Production branch: `main`
- Build command: `npm run build`
- Production deploy command: `npx wrangler deploy`
- Preview builds should use the preview command `npx wrangler preview` and must remain previews; do not configure a pull-request build to publish the production Worker.

Cloudflare's current Workers Builds documentation states that the integration currently supports **user API tokens**; account-owned API tokens are not yet supported by Workers Builds. This is separate from the GitHub Actions `WIFI_BUILD_TOKEN` secret, whose token permissions must be appropriate for the manual production workflow.

If a Workers Builds check fails, open the failed build in Cloudflare **Workers & Pages → wifi → Deployments → View Build History** and inspect the first error in its build log. Check that the selected build token is still valid and belongs to the correct Cloudflare account, that the root directory is the repository root, and that the Wrangler configuration names the existing Worker `wifi`. Replacing a GitHub Actions secret alone does not update the separate token selected in Workers Builds.

