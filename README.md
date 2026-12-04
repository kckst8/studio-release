# Release Notes Generator

Standalone local web app for generating markdown release notes from:

- merged GitHub pull requests between two tags
- Azure DevOps work items linked in those pull request descriptions

The generated output is designed to be pasted into an Azure DevOps Wiki page.

## What it does

1. Accepts a GitHub repository URL and two tags.
2. Finds the merged pull requests represented by commits in that tag range.
3. Parses PR descriptions for Azure DevOps work item references:
   - `AB#12345`
   - `https://dev.azure.com/.../_workitems/edit/12345`
4. Fetches Azure DevOps work item details.
5. Produces markdown grouped by Azure DevOps work item type, with a rendered preview alongside the raw markdown.

## Requirements

- Node.js 22+
- pnpm 10+ (recommended via Corepack)
- Azure DevOps credentials if you want work item titles, states, and types: either sign in with `az login` or provide a PAT
- Optionally, GitHub credentials to avoid GitHub API rate limits: either sign in with `gh auth login` or provide a token

## Package manager setup (pnpm)

```bash
corepack enable
corepack prepare pnpm@10.30.3 --activate
```

## Run locally

```bash
pnpm install
pnpm run dev
```

Then open:

```text
http://localhost:3001
```

Optional defaults and tokens can be placed in `.env.local` (read at server startup):

```dotenv
GITHUB_REPO=owner/repo
AZURE_ORGANIZATION=your-organization
AZURE_PROJECT=your-project
ADO_PAT=your-azure-devops-pat
GITHUB_PAT=your-github-token
```

`GITHUB_REPO`, `AZURE_ORGANIZATION`, and `AZURE_PROJECT` pre-fill empty form fields; values entered in the app take precedence.

### Using `gh` and `az` CLI sign-ins instead of tokens

If `GITHUB_PAT` or `ADO_PAT` is not set, the server falls back to your CLI sign-ins on each request, so no tokens need to be stored on disk:

- GitHub: `gh auth token`
- Azure DevOps: `az account get-access-token --resource 499b84ac-1321-427f-aa17-267ca6975798` (an Entra token, cached in memory until shortly before it expires)

```bash
gh auth login
az login
pnpm run dev
```

Environment variables still take precedence when set, so you can also pass tokens for a single run without a file:

```bash
GITHUB_PAT=$(gh auth token) pnpm run dev
```

## Production-style run

```bash
pnpm run build
pnpm start
```

## Input notes

- `Repository URL` supports:
  - `https://github.com/owner/repo`
  - `git@github.com:owner/repo.git`
  - `owner/repo`
- `Use latest tags` fills in the newest `vX.Y.Z[-pre]` tag as the target and the most recent stable release before it as the base (for example `v1.15.2` → `v1.16.0`, not `v1.15.0`), so changes already shipped in patch releases are not repeated.
- `Azure organization` and `Azure project` are optional when PR descriptions include full Azure DevOps work item URLs.
- If PR descriptions use `AB#12345` shorthand, provide Azure organization and Azure project so the app knows where to resolve those IDs.

## Output shape

The app generates markdown with:

- release title based on the target tag
- summary metadata
- sections grouped by Azure DevOps work item type
- an optional section listing PRs that had no linked work items

## Scripts

- `pnpm run dev` - start the local app in watch mode
- `pnpm run check` - run the TypeScript type-check
- `pnpm run build` - compile the app
- `pnpm test` - run the smoke tests
