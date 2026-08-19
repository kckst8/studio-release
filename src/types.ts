export type ReleaseType = "Prerelease" | "Production";

export interface GenerateReleaseNotesInput {
  repoUrl: string;
  fromTag: string;
  toTag: string;
  releaseType: ReleaseType;
  githubToken?: string;
  azureOrganization?: string;
  azureProject?: string;
  azurePat?: string;
}

export interface RepoRef {
  owner: string;
  repo: string;
}

export interface PullRequestSummary {
  number: number;
  title: string;
  url: string;
  mergedAt: string;
  body: string;
}

export interface AzureWorkItemRef {
  id: number;
  organization?: string;
  project?: string;
}

export interface AzureScope {
  organization: string;
  project: string;
}

export interface ResolvedWorkItemRef extends AzureScope {
  id: number;
}

export interface WorkItemDetails extends ResolvedWorkItemRef {
  title: string;
  type: string;
  state: string;
  tags: string[];
  url: string;
}

export interface WorkItemWithPullRequests extends WorkItemDetails {
  pullRequests: PullRequestSummary[];
}

export interface GenerateReleaseNotesResult {
  markdown: string;
  summary: {
    repo: string;
    fromTag: string;
    toTag: string;
    pullRequestCount: number;
    pullRequestsWithWorkItems: number;
    workItemCount: number;
    unlinkedPullRequestCount: number;
  };
}
