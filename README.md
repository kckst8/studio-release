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
5. Produces markdown grouped by Azure DevOps work item type.

## Requirements

- Node.js 22+
- pnpm 10+ (recommended via Corepack)
- An Azure DevOps PAT if you want work item titles, states, and types
- Optionally, a GitHub token to avoid GitHub API rate limits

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

Optional defaults and tokens can be placed in `.env` (or `.env.local`):

```dotenv
AZURE_ORGANIZATION=your-organization
AZURE_PROJECT=your-project
ADO_PAT=your-azure-devops-pat
GITHUB_PAT=your-github-token
```

Values entered in the app take precedence over `AZURE_ORGANIZATION` and `AZURE_PROJECT`.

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
