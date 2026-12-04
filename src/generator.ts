import semver, { SemVer } from "semver";

import {
  AzureScope,
  AzureWorkItemRef,
  GenerateReleaseNotesInput,
  GenerateReleaseNotesResult,
  PullRequestSummary,
  ReleaseType,
  RepoRef,
  ResolvedWorkItemRef,
  WorkItemDetails,
  WorkItemWithPullRequests,
} from "./types.js";

interface GitHubCompareCommit {
  sha: string;
}

interface GitHubCommitResponse {
  files?: Array<{
    filename: string;
    patch?: string;
  }>;
}

interface Deprecation {
  file: string;
  summary: string;
  target?: string;
}

interface GitHubCompareResponse {
  total_commits: number;
  commits: GitHubCompareCommit[];
}

interface GitHubPullRequestResponse {
  number: number;
  title: string;
  html_url: string;
  merged_at: string | null;
  body: string | null;
}

interface AzureWorkItemsResponse {
  value: Array<{
    id: number;
    fields: Record<string, string | undefined>;
  }>;
}

interface Compare404Diagnosis {
  repoAccessible: boolean;
  fromRefExists: boolean;
  toRefExists: boolean;
}

interface GitHubContentsResponse {
  content: string;
  encoding: string;
}

interface PlatformVersionRow {
  label: string;
  version: string;
}

interface PlatformVersionsResult {
  rows: PlatformVersionRow[];
  error?: string;
}

const GITHUB_API_BASE_URL = "https://api.github.com";
const MAX_CONCURRENCY = 8;
const INCLUDED_WORK_ITEM_TYPES = ["Product Backlog Item", "Bug", "Feature"];
const INCLUDED_WORK_ITEM_STATES = ["Ready to Build", "Done"];
const EXCLUDED_WORK_ITEM_TAGS = ["TechnicalDebt", "UX", "Curtis"];
const TECHNICAL_DEBT_TITLE_PATTERN = /\be2e\b|\bunit test?\b/i;
const RELEASE_TYPES: ReleaseType[] = ["Prerelease", "Production"];
const BREAKING_CHANGE_PREFIX_PATTERN = /^\s*breaking change[s]?\b[\s:\-–—]*/i;
const AZURE_BATCH_SIZE = 100;
const PLATFORM_VERSIONS_OWNER = "iTwin";
const PLATFORM_VERSIONS_REPO = "studio";
const PLATFORM_VERSIONS_REF = "release/current";
const PLATFORM_VERSIONS_PATH = "packages/framework/hoist-versions.json";

export function normalizeRepoUrl(input: string): RepoRef {
  const trimmed = input.trim();
  const sshMatch = /^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?$/i.exec(trimmed);

  if (sshMatch) {
    return {
      owner: sshMatch[1]!,
      repo: sshMatch[2]!,
    };
  }

  if (/^[^/\s]+\/[^/\s]+$/.test(trimmed)) {
    const [owner, repo] = trimmed.split("/", 2);
    return {
      owner: owner!,
      repo: repo!.replace(/\.git$/i, ""),
    };
  }

  let parsedUrl: URL;

  try {
    parsedUrl = new URL(trimmed);
  } catch {
    throw new Error("Enter a valid GitHub repository URL or owner/repo value.");
  }

  if (parsedUrl.hostname !== "github.com") {
    throw new Error("Only github.com repository URLs are supported.");
  }

  const segments = parsedUrl.pathname.split("/").filter(Boolean);
  if (segments.length < 2) {
    throw new Error("GitHub repository URLs must include both owner and repository.");
  }

  return {
    owner: segments[0]!,
    repo: segments[1]!.replace(/\.git$/i, ""),
  };
}

export function extractAzureWorkItemRefs(text: string): AzureWorkItemRef[] {
  const refs = new Map<string, AzureWorkItemRef>();

  for (const match of text.matchAll(/\bAB#(\d+)\b/gi)) {
    const id = Number(match[1]);
    refs.set(`ab-${id}`, { id });
  }

  for (const match of text.matchAll(/https:\/\/dev\.azure\.com\/([^/\s]+)\/([^/\s]+)\/_workitems\/edit\/(\d+)/gi)) {
    const organization = decodeURIComponent(match[1]!);
    const project = decodeURIComponent(match[2]!);
    const id = Number(match[3]!);
    refs.set(`url-${organization}-${project}-${id}`, { id, organization, project });
  }

  for (const match of text.matchAll(/https:\/\/[^/\s]+\.visualstudio\.com\/([^/\s]+)\/_workitems\/edit\/(\d+)/gi)) {
    const organization = decodeURIComponent(match[0].split("//")[1]!.split(".")[0]!);
    const project = decodeURIComponent(match[1]!);
    const id = Number(match[2]!);
    refs.set(`vs-${organization}-${project}-${id}`, { id, organization, project });
  }

  return [...refs.values()].sort((left, right) => left.id - right.id);
}

function resolveAzureScope(ref: AzureWorkItemRef, defaults: Partial<AzureScope>): ResolvedWorkItemRef {
  const organization = ref.organization ?? defaults.organization;
  const project = ref.project ?? defaults.project;

  if (!organization || !project) {
    throw new Error(
      `Work item ${ref.id} was referenced without a full Azure DevOps URL. Provide both Azure organization and Azure project to resolve AB# work item references.`,
    );
  }

  return {
    id: ref.id,
    organization,
    project,
  };
}

function buildGitHubHeaders(token?: string): HeadersInit {
  return {
    Accept: "application/vnd.github+json",
    "User-Agent": "release-notes-generator",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function fetchJson<T>(url: string, init: RequestInit, serviceName: string): Promise<T> {
  const response = await fetch(url, init);

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`${serviceName} request failed (${response.status} ${response.statusText}): ${body}`);
  }

  return (await response.json()) as T;
}

async function probeGitHubUrl(url: string, headers: HeadersInit): Promise<boolean> {
  const response = await fetch(url, { headers });
  return response.ok;
}

async function diagnoseCompare404(
  owner: string,
  repo: string,
  fromTag: string,
  toTag: string,
  githubToken?: string,
): Promise<Compare404Diagnosis> {
  const headers = buildGitHubHeaders(githubToken);
  const baseRepoUrl = `${GITHUB_API_BASE_URL}/repos/${owner}/${repo}`;
  const repoAccessible = await probeGitHubUrl(baseRepoUrl, headers);

  if (!repoAccessible) {
    return {
      repoAccessible: false,
      fromRefExists: false,
      toRefExists: false,
    };
  }

  const fromRefExists = await probeGitHubUrl(`${baseRepoUrl}/commits/${encodeURIComponent(fromTag)}`, headers);
  const toRefExists = await probeGitHubUrl(`${baseRepoUrl}/commits/${encodeURIComponent(toTag)}`, headers);

  return {
    repoAccessible,
    fromRefExists,
    toRefExists,
  };
}

function buildCompare404Message(
  owner: string,
  repo: string,
  fromTag: string,
  toTag: string,
  diagnosis: Compare404Diagnosis,
): string {
  const repoLabel = `${owner}/${repo}`;

  if (!diagnosis.repoAccessible) {
    return `Unable to access repository ${repoLabel}. Verify the repository exists and, if it is private, provide a GitHub token with read access.`;
  }

  if (!diagnosis.fromRefExists && !diagnosis.toRefExists) {
    return `Neither ref was found in ${repoLabel}. Verify fromTag (${fromTag}) and toTag (${toTag}) are valid tags, branches, or commit SHAs in this repository.`;
  }

  if (!diagnosis.fromRefExists) {
    return `fromTag (${fromTag}) was not found in ${repoLabel}. Use an existing tag, branch, or commit SHA.`;
  }

  if (!diagnosis.toRefExists) {
    return `toTag (${toTag}) was not found in ${repoLabel}. Use an existing tag, branch, or commit SHA.`;
  }

  return `GitHub could not compare ${fromTag}...${toTag} in ${repoLabel}. Verify both refs are comparable in the same repository.`;
}

async function fetchCompareCommits(owner: string, repo: string, fromTag: string, toTag: string, githubToken?: string) {
  const commits: GitHubCompareCommit[] = [];
  const perPage = 100;
  let page = 1;
  let totalCommits = 0;

  while (true) {
    const compareUrl = new URL(`${GITHUB_API_BASE_URL}/repos/${owner}/${repo}/compare/${encodeURIComponent(fromTag)}...${encodeURIComponent(toTag)}`);
    compareUrl.searchParams.set("page", String(page));
    compareUrl.searchParams.set("per_page", String(perPage));

    let result: GitHubCompareResponse;

    try {
      result = await fetchJson<GitHubCompareResponse>(
        compareUrl.toString(),
        { headers: buildGitHubHeaders(githubToken) },
        "GitHub compare",
      );
    } catch (error) {
      if (error instanceof Error && /GitHub compare request failed \(404 Not Found\)/.test(error.message)) {
        const diagnosis = await diagnoseCompare404(owner, repo, fromTag, toTag, githubToken);
        throw new Error(buildCompare404Message(owner, repo, fromTag, toTag, diagnosis));
      }

      throw error;
    }

    totalCommits = result.total_commits;
    commits.push(...result.commits);

    if (result.commits.length < perPage || commits.length >= totalCommits) {
      break;
    }

    page += 1;
  }

  return [...new Map(commits.map((commit) => [commit.sha, commit])).values()];
}

interface VersionTag {
  name: string;
  version: SemVer;
}

/**
 * Picks the newest `vX.Y.Z[-pre]` tag as the target and the newest stable release before it as the base,
 * so patch releases that already shipped are not repeated in the notes.
 */
export function selectLatestTagRange(tagNames: string[]): { fromTag: string; toTag: string } {
  const tags = tagNames
    .filter((name) => name.startsWith("v"))
    .flatMap((name): VersionTag[] => {
      const version = semver.parse(name);
      return version ? [{ name, version }] : [];
    })
    .sort((left, right) => semver.rcompare(left.version, right.version));

  const toTag = tags[0];
  if (!toTag) {
    throw new Error("No version tags (vX.Y.Z) were found in the repository.");
  }

  const fromTag = tags.find((tag) => tag.version.prerelease.length === 0 && semver.lt(tag.version, toTag.version));
  if (!fromTag) {
    throw new Error(`No stable version tag older than ${toTag.name} was found in the repository.`);
  }

  return { fromTag: fromTag.name, toTag: toTag.name };
}

export async function fetchLatestTagRange(repoUrl: string, githubToken?: string) {
  const { owner, repo } = normalizeRepoUrl(repoUrl);
  const refs = await fetchJson<Array<{ ref: string }>>(
    `${GITHUB_API_BASE_URL}/repos/${owner}/${repo}/git/matching-refs/tags/v`,
    { headers: buildGitHubHeaders(githubToken) },
    "GitHub tags",
  );

  return selectLatestTagRange(refs.map(({ ref }) => ref.replace(/^refs\/tags\//, "")));
}

async function mapWithConcurrency<TInput, TOutput>(
  items: TInput[],
  mapper: (item: TInput) => Promise<TOutput>,
  concurrency = MAX_CONCURRENCY,
): Promise<TOutput[]> {
  const results: TOutput[] = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const currentIndex = nextIndex;
      nextIndex += 1;

      if (currentIndex >= items.length) {
        return;
      }

      results[currentIndex] = await mapper(items[currentIndex]!);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

async function fetchPullRequestsForCommit(owner: string, repo: string, sha: string, githubToken?: string): Promise<PullRequestSummary[]> {
  const url = `${GITHUB_API_BASE_URL}/repos/${owner}/${repo}/commits/${sha}/pulls`;
  const pullRequests = await fetchJson<GitHubPullRequestResponse[]>(
    url,
    { headers: buildGitHubHeaders(githubToken) },
    "GitHub commit pulls",
  );

  return pullRequests
    .filter((pullRequest) => pullRequest.merged_at)
    .map((pullRequest) => ({
      number: pullRequest.number,
      title: pullRequest.title,
      url: pullRequest.html_url,
      mergedAt: pullRequest.merged_at!,
      body: pullRequest.body ?? "",
    }));
}

function describeDeprecatedDeclaration(line: string): string | undefined {
  const functionMatch = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([\w$]+)/.exec(line);
  if (functionMatch) {
    return `${functionMatch[1]}()`;
  }

  const methodMatch = /^(?:(?:public|private|protected|static|async|readonly)\s+)*(?:get\s+|set\s+)?([\w$]+)\s*\(/.exec(line);
  if (methodMatch) {
    return `${methodMatch[1]}()`;
  }

  const propertyMatch = /^(?:(?:public|private|protected|static|readonly|declare|abstract)\s+)*(?:get\s+|set\s+)?([\w$]+)\??\s*(?::|=)/.exec(line);
  if (propertyMatch) {
    return propertyMatch[1]!;
  }

  return undefined;
}

function extractDeprecations(files: GitHubCommitResponse["files"]): Deprecation[] {
  const deprecations: Deprecation[] = [];

  for (const file of files ?? []) {
    let pendingDeprecation: Deprecation | undefined;

    for (const line of file.patch?.split("\n") ?? []) {
      const match = /^\+(?!\+\+)\s*(?:\*\s*)?@deprecated\b\s*(.*)$/i.exec(line);
      if (match) {
        const summary = match[1]!.replace(/\*\/\s*$/, "").trim() || "Marked as deprecated.";
        pendingDeprecation = { file: file.filename, summary };
        deprecations.push(pendingDeprecation);
        continue;
      }

      if (!pendingDeprecation || line.startsWith("-") || line.startsWith("@@")) {
        continue;
      }

      const context = line.startsWith("+") || line.startsWith(" ") ? line.slice(1).trim() : "";
      if (!context || context.startsWith("*") || context.startsWith("/") || context.startsWith("@")) {
        continue;
      }

      const target = describeDeprecatedDeclaration(context);
      if (target) {
        pendingDeprecation.target = target;
        pendingDeprecation = undefined;
      }
    }
  }

  return deprecations;
}

async function fetchCommitDeprecations(owner: string, repo: string, sha: string, githubToken?: string): Promise<Deprecation[]> {
  const url = `${GITHUB_API_BASE_URL}/repos/${owner}/${repo}/commits/${sha}`;
  const commit = await fetchJson<GitHubCommitResponse>(
    url,
    { headers: buildGitHubHeaders(githubToken) },
    "GitHub commit",
  );
  return extractDeprecations(commit.files);
}

async function collectReleaseData(owner: string, repo: string, fromTag: string, toTag: string, githubToken?: string) {
  const commits = await fetchCompareCommits(owner, repo, fromTag, toTag, githubToken);
  const commitData = await mapWithConcurrency(commits, async (commit) => {
    const [pullRequests, deprecations] = await Promise.all([
      fetchPullRequestsForCommit(owner, repo, commit.sha, githubToken),
      fetchCommitDeprecations(owner, repo, commit.sha, githubToken),
    ]);
    return { pullRequests, deprecations };
  });

  const uniquePullRequests = new Map<number, PullRequestSummary>();
  const uniqueDeprecations = new Map<string, Deprecation>();
  for (const { pullRequests, deprecations } of commitData) {
    for (const pullRequest of pullRequests) {
      uniquePullRequests.set(pullRequest.number, pullRequest);
    }
    for (const deprecation of deprecations) {
      uniqueDeprecations.set(`${deprecation.file}\u0000${deprecation.summary}`, deprecation);
    }
  }

  return {
    pullRequests: [...uniquePullRequests.values()].sort((left, right) => left.mergedAt.localeCompare(right.mergedAt)),
    deprecations: [...uniqueDeprecations.values()].sort((left, right) =>
      left.file.localeCompare(right.file) || left.summary.localeCompare(right.summary),
    ),
  };
}

// Entra access tokens (e.g. from `az account get-access-token`) are JWTs and must be sent as
// Bearer tokens; Azure DevOps PATs never contain dots and use Basic auth.
const JWT_PATTERN = /^[\w-]+\.[\w-]+\.[\w-]+$/;

function buildAzureHeaders(azureToken: string): HeadersInit {
  return {
    Accept: "application/json",
    Authorization: JWT_PATTERN.test(azureToken)
      ? `Bearer ${azureToken}`
      : `Basic ${Buffer.from(`:${azureToken}`).toString("base64")}`,
  };
}

function normalizePlatformVersionRows(parsed: unknown): PlatformVersionRow[] {
  if (Array.isArray(parsed)) {
    return parsed.map((entry) => {
      if (entry && typeof entry === "object") {
        const record = entry as Record<string, unknown>;
        const label = String(record.name ?? record.platform ?? record.package ?? record.label ?? "Unknown");
        const version = String(record.version ?? record.value ?? "");
        return { label, version };
      }
      return { label: String(entry), version: "" };
    });
  }

  if (parsed && typeof parsed === "object") {
    return Object.entries(parsed as Record<string, unknown>).map(([label, version]) => ({
      label,
      version: String(version),
    }));
  }

  return [];
}

async function fetchPlatformVersions(githubToken?: string): Promise<PlatformVersionsResult> {
  try {
    const url = new URL(
      `${GITHUB_API_BASE_URL}/repos/${PLATFORM_VERSIONS_OWNER}/${PLATFORM_VERSIONS_REPO}/contents/${PLATFORM_VERSIONS_PATH}`,
    );
    url.searchParams.set("ref", PLATFORM_VERSIONS_REF);

    const response = await fetchJson<GitHubContentsResponse>(
      url.toString(),
      { headers: buildGitHubHeaders(githubToken) },
      "GitHub hoist-versions.json",
    );

    const decoded = Buffer.from(response.content, response.encoding === "base64" ? "base64" : "utf8").toString("utf8");
    return { rows: normalizePlatformVersionRows(JSON.parse(decoded)) };
  } catch (error) {
    return { rows: [], error: error instanceof Error ? error.message : "Unexpected error" };
  }
}

function chunk<T>(items: T[], size: number): T[][] {
  const output: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    output.push(items.slice(index, index + size));
  }
  return output;
}

function buildAzureWorkItemUrl(scope: AzureScope, id: number) {
  return `https://dev.azure.com/${encodeURIComponent(scope.organization)}/${encodeURIComponent(scope.project)}/_workitems/edit/${id}`;
}

// Some work items are effectively TechnicalDebt (e2e/unit test work) but were never tagged as such.
function isTechnicalDebtByTitle(title: string): boolean {
  return TECHNICAL_DEBT_TITLE_PATTERN.test(title);
}

function extractBreakingChangePullRequests(
  workItems: WorkItemWithPullRequests[],
  unlinkedPullRequests: PullRequestSummary[],
): Array<{ number: number; url: string; label: string }> {
  const seen = new Map<number, { number: number; url: string; label: string }>();
  const allPullRequests = [
    ...unlinkedPullRequests,
    ...workItems.flatMap((workItem) => workItem.pullRequests),
  ];

  for (const pullRequest of allPullRequests) {
    const match = BREAKING_CHANGE_PREFIX_PATTERN.exec(pullRequest.title);
    if (!match || seen.has(pullRequest.number)) {
      continue;
    }
    // Trim again after slicing to handle unusual spacing/colons that fall outside the anchored prefix.
    const remainder = pullRequest.title.slice(match[0].length).replace(/^[\s:]+/, "").trim();
    seen.set(pullRequest.number, {
      number: pullRequest.number,
      url: pullRequest.url,
      label: remainder || pullRequest.title.trim(),
    });
  }

  return [...seen.values()].sort((left, right) => left.number - right.number);
}

async function markAzureWorkItemDone(organization: string, project: string, id: number, azurePat: string): Promise<void> {
  const url = `https://dev.azure.com/${encodeURIComponent(organization)}/${encodeURIComponent(project)}/_apis/wit/workitems/${id}?api-version=7.1`;
  const response = await fetch(url, {
    method: "PATCH",
    headers: {
      ...buildAzureHeaders(azurePat),
      "Content-Type": "application/json-patch+json",
    },
    body: JSON.stringify([{ op: "replace", path: "/fields/System.State", value: "Done" }]),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Azure DevOps work item update failed (${response.status} ${response.statusText}): ${body}`);
  }
}

async function fetchAzureWorkItems(organization: string, ids: number[], azurePat: string): Promise<WorkItemDetails[]> {
  const batches = chunk(ids, AZURE_BATCH_SIZE);
  const results = await Promise.all(
    batches.map(async (batch) => {
      // Work item IDs are unique per organization, so query at the org level rather than
      // per-project: the project segment in a referenced URL isn't authoritative identity.
      const url = new URL(`https://dev.azure.com/${encodeURIComponent(organization)}/_apis/wit/workitems`);
      url.searchParams.set("ids", batch.join(","));
      url.searchParams.set("fields", "System.Id,System.Title,System.WorkItemType,System.State,System.TeamProject,System.Tags");
      url.searchParams.set("api-version", "7.1");

      const response = await fetchJson<AzureWorkItemsResponse>(
        url.toString(),
        { headers: buildAzureHeaders(azurePat) },
        "Azure DevOps work items",
      );

      return response.value.map((item) => {
        const project = item.fields["System.TeamProject"] ?? "Unknown";
        const tags = (item.fields["System.Tags"] ?? "")
          .split(";")
          .map((tag) => tag.trim())
          .filter((tag) => tag.length > 0);
        return {
          id: item.id,
          organization,
          project,
          title: item.fields["System.Title"] ?? `Work item ${item.id}`,
          type: item.fields["System.WorkItemType"] ?? "Unknown",
          state: item.fields["System.State"] ?? "Unknown",
          tags,
          url: buildAzureWorkItemUrl({ organization, project }, item.id),
        };
      });
    }),
  );

  const workItems = results.flat().sort((left, right) => left.id - right.id);
  const readyToBuildItems = workItems.filter((workItem) => workItem.state === "Ready to Build");

  // Advance completed work items in Azure DevOps so they don't stay "Ready to Build" post-release.
  await mapWithConcurrency(readyToBuildItems, async (workItem) => {
    await markAzureWorkItemDone(workItem.organization, workItem.project, workItem.id, azurePat);
    workItem.state = "Done";
  });

  return workItems;
}

export function renderMarkdown(params: {
  owner: string;
  repo: string;
  fromTag: string;
  toTag: string;
  releaseType: ReleaseType;
  platformVersions: PlatformVersionsResult;
  workItems: WorkItemWithPullRequests[];
  unlinkedPullRequests: PullRequestSummary[];
  deprecations?: Deprecation[];
}): string {
  const includedWorkItems = params.workItems.filter(
    (workItem) =>
      INCLUDED_WORK_ITEM_TYPES.includes(workItem.type) &&
      INCLUDED_WORK_ITEM_STATES.includes(workItem.state) &&
      !workItem.tags.some((tag) => EXCLUDED_WORK_ITEM_TAGS.includes(tag)) &&
      !isTechnicalDebtByTitle(workItem.title),
  );
  const bulletPrefixByType: Record<string, string> = {
    Bug: "🐛 ",
    "Product Backlog Item": "➕ ",
    Feature: "✨ ",
  };
  const sectionOrder: Record<string, number> = {
    Feature: 1,
    "Product Backlog Item": 2,
    Bug: 3,
  };
  const sectionHeadingByType: Record<string, string> = {
    Feature: "Features",
    "Product Backlog Item": "Enhancements",
    Bug: "Bugs",
  };
  const uniquePullRequestCount = new Set([
    ...params.unlinkedPullRequests.map((pullRequest) => pullRequest.number),
    ...params.workItems.flatMap((workItem) => workItem.pullRequests.map((pullRequest) => pullRequest.number)),
  ]).size;

  const sections = new Map<string, WorkItemWithPullRequests[]>();
  for (const workItem of includedWorkItems) {
    const items = sections.get(workItem.type) ?? [];
    items.push(workItem);
    sections.set(workItem.type, items);
  }

  const compareUrl = `https://github.com/${params.owner}/${params.repo}/compare/${params.fromTag}...${params.toTag}`;
  const releaseDate = new Date().toISOString().slice(0, 10);

  const lines = [
    // Style the <summary> itself (not a nested block element like <h2>) so the
    // disclosure arrow stays inline with the heading text instead of on its own line.
    "<details open>",
    `<summary style="font-size: 1.5em; font-weight: 600;">Release Details</summary>`,
    "",
    `- Release Type: ${params.releaseType}`,
    `- Version: ${params.toTag.replace(/^v/i, "")}`,
    `- Release Date: ${releaseDate}`,
    `- [Commits](${compareUrl})`,
    "",
    "</details>",
    "",
    "<details open>",
    `<summary style="font-size: 1.5em; font-weight: 600;">Platform Versions</summary>`,
    "",
  ];

  if (params.platformVersions.error) {
    lines.push(`_Unable to load platform versions: ${params.platformVersions.error}_`);
  } else if (params.platformVersions.rows.length === 0) {
    lines.push("_No platform versions found._");
  } else {
    for (const row of params.platformVersions.rows) {
      lines.push(`- ${row.label}: ${row.version}`);
    }
  }
  lines.push("", "</details>", "");

  if (includedWorkItems.length === 0) {
    lines.push("## No linked Azure DevOps work items found", "", "No merged pull requests in the selected tag range contained linked work items.", "");
  } else {
    for (const [type, workItems] of [...sections.entries()].sort(([left], [right]) => (sectionOrder[left] ?? Number.MAX_SAFE_INTEGER) - (sectionOrder[right] ?? Number.MAX_SAFE_INTEGER))) {
      const heading = sectionHeadingByType[type] ?? type;
      lines.push("<details open>", `<summary style="font-size: 1.5em; font-weight: 600;">${heading}</summary>`, "");
      for (const workItem of [...workItems].sort((left, right) => left.id - right.id)) {
        const pullRequestLinks = workItem.pullRequests
          .map((pullRequest) => `[#${pullRequest.number}](${pullRequest.url})`)
          .join(", ");
        const bulletPrefix = bulletPrefixByType[workItem.type] ?? "";
        lines.push(`- ${bulletPrefix}[${workItem.id}](${workItem.url}) ${workItem.title} _(PRs: ${pullRequestLinks})_`);
      }
      lines.push("", "</details>", "");
    }
  }

  if (params.deprecations?.length) {
    lines.push("<details open>", `<summary style="font-size: 1.5em; font-weight: 600;">Deprecations</summary>`, "");
    for (const deprecation of params.deprecations) {
      const target = deprecation.target ? `: \`${deprecation.target}\`` : "";
      lines.push(`- \`${deprecation.file}\`${target} - ${deprecation.summary}`);
    }
    lines.push("", "</details>", "");
  }

  const breakingChanges = extractBreakingChangePullRequests(params.workItems, params.unlinkedPullRequests);
  if (breakingChanges.length > 0) {
    lines.push("<details open>", `<summary style="font-size: 1.5em; font-weight: 600;">Breaking Changes</summary>`, "");
    for (const breakingChange of breakingChanges) {
      lines.push(`- [${breakingChange.label}](${breakingChange.url})`);
    }
    lines.push("", "</details>", "");
  }

  return lines.join("\n");
}

export async function generateReleaseNotes(input: GenerateReleaseNotesInput): Promise<GenerateReleaseNotesResult> {
  if (!input.repoUrl.trim()) {
    throw new Error("Repository URL is required.");
  }
  if (!input.fromTag.trim()) {
    throw new Error("From tag is required.");
  }
  if (!input.toTag.trim()) {
    throw new Error("To tag is required.");
  }
  if (!RELEASE_TYPES.includes(input.releaseType)) {
    throw new Error(`Release type must be one of: ${RELEASE_TYPES.join(", ")}.`);
  }

  const { owner, repo } = normalizeRepoUrl(input.repoUrl);
  const githubToken = input.githubToken?.trim() || undefined;
  const [releaseData, platformVersions] = await Promise.all([
    collectReleaseData(owner, repo, input.fromTag.trim(), input.toTag.trim(), githubToken),
    fetchPlatformVersions(githubToken),
  ]);
  const { pullRequests, deprecations } = releaseData;
  const defaultAzureScope: Partial<AzureScope> = {};

  if (input.azureOrganization?.trim()) {
    defaultAzureScope.organization = input.azureOrganization.trim();
  }
  if (input.azureProject?.trim()) {
    defaultAzureScope.project = input.azureProject.trim();
  }

  const workItemMap = new Map<string, { ref: ResolvedWorkItemRef; pullRequests: PullRequestSummary[] }>();
  const unlinkedPullRequests: PullRequestSummary[] = [];

  for (const pullRequest of pullRequests) {
    const refs = extractAzureWorkItemRefs(pullRequest.body);
    if (refs.length === 0) {
      unlinkedPullRequests.push(pullRequest);
      continue;
    }

    for (const ref of refs) {
      const resolvedRef = resolveAzureScope(ref, defaultAzureScope);
      // Work item IDs are unique per organization (case-insensitive), regardless of which
      // project name the referencing PR happened to use, so identity is org+id only. This
      // also means the same work item referenced by many PRs collapses into one entry.
      const key = `${resolvedRef.organization.toLowerCase()}/${resolvedRef.id}`;
      const entry = workItemMap.get(key) ?? { ref: resolvedRef, pullRequests: [] };
      if (!entry.pullRequests.some((existing) => existing.number === pullRequest.number)) {
        entry.pullRequests.push(pullRequest);
      }
      workItemMap.set(key, entry);
    }
  }

  if (workItemMap.size > 0 && !input.azurePat?.trim()) {
    throw new Error(
      "Azure DevOps credentials are required to fetch linked work item details. Set ADO_PAT or sign in with `az login`.",
    );
  }

  const idsByOrganization = new Map<string, { organization: string; ids: Set<number> }>();
  for (const entry of workItemMap.values()) {
    const orgKey = entry.ref.organization.toLowerCase();
    const group = idsByOrganization.get(orgKey) ?? { organization: entry.ref.organization, ids: new Set<number>() };
    group.ids.add(entry.ref.id);
    idsByOrganization.set(orgKey, group);
  }

  const resolvedWorkItems: WorkItemWithPullRequests[] = [];
  for (const { organization, ids } of idsByOrganization.values()) {
    const workItems = await fetchAzureWorkItems(organization, [...ids], input.azurePat!.trim());

    for (const workItem of workItems) {
      const key = `${workItem.organization.toLowerCase()}/${workItem.id}`;
      const related = workItemMap.get(key);
      if (!related) {
        continue;
      }

      resolvedWorkItems.push({
        ...workItem,
        pullRequests: related.pullRequests.sort((left, right) => left.number - right.number),
      });
    }
  }

  const includedWorkItems = resolvedWorkItems.filter(
    (workItem) =>
      INCLUDED_WORK_ITEM_TYPES.includes(workItem.type) &&
      INCLUDED_WORK_ITEM_STATES.includes(workItem.state) &&
      !workItem.tags.some((tag) => EXCLUDED_WORK_ITEM_TAGS.includes(tag)) &&
      !isTechnicalDebtByTitle(workItem.title),
  );
  const markdown = renderMarkdown({
    owner,
    repo,
    fromTag: input.fromTag.trim(),
    toTag: input.toTag.trim(),
    releaseType: input.releaseType,
    platformVersions,
    workItems: includedWorkItems.sort((left, right) => {
      const typeCompare = left.type.localeCompare(right.type);
      return typeCompare !== 0 ? typeCompare : left.id - right.id;
    }),
    unlinkedPullRequests,
    deprecations,
  });

  return {
    markdown,
    summary: {
      repo: `${owner}/${repo}`,
      fromTag: input.fromTag.trim(),
      toTag: input.toTag.trim(),
      pullRequestCount: pullRequests.length,
      pullRequestsWithWorkItems: pullRequests.length - unlinkedPullRequests.length,
      workItemCount: includedWorkItems.length,
      unlinkedPullRequestCount: unlinkedPullRequests.length,
    },
  };
}
