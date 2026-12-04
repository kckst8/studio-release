import test from "node:test";
import assert from "node:assert/strict";

import {
  extractAzureWorkItemRefs,
  generateReleaseNotes,
  normalizeRepoUrl,
  renderMarkdown,
  selectLatestTagRange,
} from "../generator.js";

test("normalizeRepoUrl supports GitHub URLs and owner/repo syntax", () => {
  assert.deepEqual(normalizeRepoUrl("https://github.com/iTwin/studio"), {
    owner: "iTwin",
    repo: "studio",
  });

  assert.deepEqual(normalizeRepoUrl("iTwin/studio"), {
    owner: "iTwin",
    repo: "studio",
  });

  assert.deepEqual(normalizeRepoUrl("git@github.com:iTwin/studio.git"), {
    owner: "iTwin",
    repo: "studio",
  });
});

test("normalizeRepoUrl rejects non-GitHub hosts", () => {
  assert.throws(
    () => normalizeRepoUrl("https://gitlab.com/iTwin/studio"),
    /Only github\.com repository URLs are supported/,
  );
});

test("extractAzureWorkItemRefs finds both AB references and full Azure DevOps URLs", () => {
  const refs = extractAzureWorkItemRefs(
    "Implements AB#123 and https://dev.azure.com/bentleycs/iModelTechnologies/_workitems/edit/456",
  );

  assert.deepEqual(refs, [
    { id: 123 },
    { id: 456, organization: "bentleycs", project: "iModelTechnologies" },
  ]);
});

test("extractAzureWorkItemRefs deduplicates and supports visualstudio URLs", () => {
  const refs = extractAzureWorkItemRefs(
    [
      "AB#5 AB#5",
      "https://legacy.visualstudio.com/ProjectA/_workitems/edit/77",
      "https://dev.azure.com/org/ProjectA/_workitems/edit/77",
    ].join("\n"),
  );

  assert.deepEqual(refs, [
    { id: 5 },
    { id: 77, organization: "org", project: "ProjectA" },
    { id: 77, organization: "legacy", project: "ProjectA" },
  ]);
});

test("renderMarkdown groups work items by type", () => {
  const markdown = renderMarkdown({
    owner: "iTwin",
    repo: "studio",
    fromTag: "v1.0.0",
    toTag: "v1.0.1",
    releaseType: "Production",
    platformVersions: { rows: [] },
    workItems: [
      {
        id: 12,
        organization: "bentleycs",
        project: "iModelTechnologies",
        title: "Fix startup issue",
        type: "Bug",
        state: "Done",
        tags: [],
        url: "https://dev.azure.com/bentleycs/iModelTechnologies/_workitems/edit/12",
        pullRequests: [{ number: 5, title: "Fix startup", url: "https://github.com/iTwin/studio/pull/5", mergedAt: "2026-01-01T00:00:00Z", body: "" }],
      },
      {
        id: 34,
        organization: "bentleycs",
        project: "iModelTechnologies",
        title: "Add report export",
        type: "Feature",
        state: "Ready to Build",
        tags: [],
        url: "https://dev.azure.com/bentleycs/iModelTechnologies/_workitems/edit/34",
        pullRequests: [{ number: 8, title: "Add export", url: "https://github.com/iTwin/studio/pull/8", mergedAt: "2026-01-02T00:00:00Z", body: "" }],
      },
      {
        id: 56,
        organization: "bentleycs",
        project: "iModelTechnologies",
        title: "Improve report export",
        type: "Product Backlog Item",
        state: "Done",
        tags: [],
        url: "https://dev.azure.com/bentleycs/iModelTechnologies/_workitems/edit/56",
        pullRequests: [{ number: 9, title: "Improve export", url: "https://github.com/iTwin/studio/pull/9", mergedAt: "2026-01-03T00:00:00Z", body: "" }],
      },
    ],
    unlinkedPullRequests: [],
  });

  assert.match(markdown, /<summary[^>]*>Bugs<\/summary>/);
  assert.match(markdown, /<summary[^>]*>Features<\/summary>/);
  assert.match(markdown, /<summary[^>]*>Enhancements<\/summary>/);
  assert.ok(markdown.indexOf(">Features</summary>") < markdown.indexOf(">Enhancements</summary>"));
  assert.ok(markdown.indexOf(">Enhancements</summary>") < markdown.indexOf(">Bugs</summary>"));
  assert.match(markdown, /- 🐛 \[12\].*Fix startup issue/);
  assert.match(markdown, /- ✨ \[34\].*Add report export/);
  assert.match(markdown, /- ➕ \[56\].*Improve report export/);
  assert.match(markdown, /\[#5\]\(https:\/\/github\.com\/iTwin\/studio\/pull\/5\)/);
});

test("renderMarkdown includes release metadata header", () => {
  const markdown = renderMarkdown({
    owner: "iTwin",
    repo: "studio",
    fromTag: "v1.12.0",
    toTag: "v1.12.1",
    releaseType: "Production",
    platformVersions: { rows: [] },
    workItems: [],
    unlinkedPullRequests: [],
  });

  assert.match(markdown, /<summary[^>]*>Release Details<\/summary>/);
  assert.match(markdown, /^- Release Type: Production$/m);
  assert.match(markdown, /^- Version: 1\.12\.1$/m);
  assert.match(markdown, /^- Release Date: \d{4}-\d{2}-\d{2}$/m);
  assert.match(
    markdown,
    /^- \[Commits\]\(https:\/\/github\.com\/iTwin\/studio\/compare\/v1\.12\.0\.\.\.v1\.12\.1\)$/m,
  );
});

test("renderMarkdown ignores work items tagged TechnicalDebt", () => {
  const markdown = renderMarkdown({
    owner: "iTwin",
    repo: "studio",
    fromTag: "v1.0.0",
    toTag: "v1.0.1",
    releaseType: "Prerelease",
    platformVersions: { rows: [] },
    workItems: [
      {
        id: 34,
        organization: "bentleycs",
        project: "iModelTechnologies",
        title: "Pay down interest",
        type: "Feature",
        state: "Done",
        tags: ["TechnicalDebt"],
        url: "https://dev.azure.com/bentleycs/iModelTechnologies/_workitems/edit/34",
        pullRequests: [{ number: 8, title: "Pay down interest", url: "https://github.com/iTwin/studio/pull/8", mergedAt: "2026-01-02T00:00:00Z", body: "" }],
      },
      {
        id: 56,
        organization: "bentleycs",
        project: "iModelTechnologies",
        title: "Improve report export",
        type: "Product Backlog Item",
        state: "Done",
        tags: ["OtherTag", "TechnicalDebt"],
        url: "https://dev.azure.com/bentleycs/iModelTechnologies/_workitems/edit/56",
        pullRequests: [{ number: 9, title: "Improve export", url: "https://github.com/iTwin/studio/pull/9", mergedAt: "2026-01-03T00:00:00Z", body: "" }],
      },
      {
        id: 78,
        organization: "bentleycs",
        project: "iModelTechnologies",
        title: "Add report import",
        type: "Feature",
        state: "Done",
        tags: ["OtherTag"],
        url: "https://dev.azure.com/bentleycs/iModelTechnologies/_workitems/edit/78",
        pullRequests: [{ number: 10, title: "Add import", url: "https://github.com/iTwin/studio/pull/10", mergedAt: "2026-01-04T00:00:00Z", body: "" }],
      },
    ],
    unlinkedPullRequests: [],
  });

  assert.doesNotMatch(markdown, /Pay down interest/);
  assert.doesNotMatch(markdown, /Improve report export/);
  assert.match(markdown, /- ✨ \[78\].*Add report import/);
});

test("renderMarkdown ignores unsupported work item types", () => {
  const markdown = renderMarkdown({
    owner: "iTwin",
    repo: "studio",
    fromTag: "v1.0.0",
    toTag: "v1.0.1",
    releaseType: "Prerelease",
    platformVersions: { rows: [] },
    workItems: [
      {
        id: 34,
        organization: "bentleycs",
        project: "iModelTechnologies",
        title: "Write release documentation",
        type: "User Story",
        state: "Closed",
        tags: [],
        url: "https://dev.azure.com/bentleycs/iModelTechnologies/_workitems/edit/34",
        pullRequests: [{ number: 8, title: "Write docs", url: "https://github.com/iTwin/studio/pull/8", mergedAt: "2026-01-02T00:00:00Z", body: "" }],
      },
    ],
    unlinkedPullRequests: [],
  });

  assert.match(markdown, /^## No linked Azure DevOps work items found$/m);
  assert.doesNotMatch(markdown, /Write release documentation/);
});

test("renderMarkdown ignores work items outside Ready to Build/Done states", () => {
  const markdown = renderMarkdown({
    owner: "iTwin",
    repo: "studio",
    fromTag: "v1.0.0",
    toTag: "v1.0.1",
    releaseType: "Prerelease",
    platformVersions: { rows: [] },
    workItems: [
      {
        id: 34,
        organization: "bentleycs",
        project: "iModelTechnologies",
        title: "Add report export",
        type: "Feature",
        state: "Closed",
        tags: [],
        url: "https://dev.azure.com/bentleycs/iModelTechnologies/_workitems/edit/34",
        pullRequests: [{ number: 8, title: "Add export", url: "https://github.com/iTwin/studio/pull/8", mergedAt: "2026-01-02T00:00:00Z", body: "" }],
      },
      {
        id: 56,
        organization: "bentleycs",
        project: "iModelTechnologies",
        title: "Improve report export",
        type: "Product Backlog Item",
        state: "Ready to Build",
        tags: [],
        url: "https://dev.azure.com/bentleycs/iModelTechnologies/_workitems/edit/56",
        pullRequests: [{ number: 9, title: "Improve export", url: "https://github.com/iTwin/studio/pull/9", mergedAt: "2026-01-03T00:00:00Z", body: "" }],
      },
    ],
    unlinkedPullRequests: [],
  });

  assert.doesNotMatch(markdown, /Add report export/);
  assert.match(markdown, /- ➕ \[56\].*Improve report export/);
});

test("renderMarkdown labels Product Backlog Item sections as Enhancements", () => {
  const markdown = renderMarkdown({
    owner: "iTwin",
    repo: "studio",
    fromTag: "v1.0.0",
    toTag: "v1.0.1",
    releaseType: "Prerelease",
    platformVersions: { rows: [] },
    workItems: [
      {
        id: 34,
        organization: "bentleycs",
        project: "iModelTechnologies",
        title: "Add report export",
        type: "Product Backlog Item",
        state: "Done",
        tags: [],
        url: "https://dev.azure.com/bentleycs/iModelTechnologies/_workitems/edit/34",
        pullRequests: [{ number: 8, title: "Add export", url: "https://github.com/iTwin/studio/pull/8", mergedAt: "2026-01-02T00:00:00Z", body: "" }],
      },
    ],
    unlinkedPullRequests: [],
  });

  assert.match(markdown, /<summary[^>]*>Enhancements<\/summary>/);
  assert.doesNotMatch(markdown, /<summary[^>]*>Product Backlog Item<\/summary>/);
  assert.match(markdown, /- ➕ \[34\].*Add report export/);
});

test("renderMarkdown adds a shiny prefix to Feature work items", () => {
  const markdown = renderMarkdown({
    owner: "iTwin",
    repo: "studio",
    fromTag: "v1.0.0",
    toTag: "v1.0.1",
    releaseType: "Prerelease",
    platformVersions: { rows: [] },
    workItems: [
      {
        id: 56,
        organization: "bentleycs",
        project: "iModelTechnologies",
        title: "Add a new workflow",
        type: "Feature",
        state: "Ready to Build",
        tags: [],
        url: "https://dev.azure.com/bentleycs/iModelTechnologies/_workitems/edit/56",
        pullRequests: [{ number: 9, title: "Add workflow", url: "https://github.com/iTwin/studio/pull/9", mergedAt: "2026-01-03T00:00:00Z", body: "" }],
      },
    ],
    unlinkedPullRequests: [],
  });

  assert.match(markdown, /- ✨ \[56\].*Add a new workflow/);
});

test("renderMarkdown renders Platform Versions rows under a collapsible heading", () => {
  const markdown = renderMarkdown({
    owner: "iTwin",
    repo: "studio",
    fromTag: "v1.0.0",
    toTag: "v1.0.1",
    releaseType: "Production",
    platformVersions: {
      rows: [
        { label: "iModelJs", version: "4.2.0" },
        { label: "AppUi", version: "5.1.3" },
      ],
    },
    workItems: [],
    unlinkedPullRequests: [],
  });

  assert.match(markdown, /<summary[^>]*>Platform Versions<\/summary>/);
  assert.match(markdown, /^- iModelJs: 4\.2\.0$/m);
  assert.match(markdown, /^- AppUi: 5\.1\.3$/m);
});

test("renderMarkdown reports when Platform Versions could not be loaded", () => {
  const markdown = renderMarkdown({
    owner: "iTwin",
    repo: "studio",
    fromTag: "v1.0.0",
    toTag: "v1.0.1",
    releaseType: "Production",
    platformVersions: { rows: [], error: "GitHub hoist-versions.json request failed (404 Not Found): not found" },
    workItems: [],
    unlinkedPullRequests: [],
  });

  assert.match(markdown, /_Unable to load platform versions: GitHub hoist-versions\.json request failed/);
});

test("renderMarkdown includes empty-work-items section and unlinked pull requests", () => {
  const markdown = renderMarkdown({
    owner: "iTwin",
    repo: "studio",
    fromTag: "v1.0.0",
    toTag: "v1.0.2",
    releaseType: "Production",
    platformVersions: { rows: [] },
    workItems: [],
    unlinkedPullRequests: [
      {
        number: 15,
        title: "Refactor parser",
        url: "https://github.com/iTwin/studio/pull/15",
        mergedAt: "2026-01-03T00:00:00Z",
        body: "",
      },
    ],
  });

  assert.match(markdown, /^## No linked Azure DevOps work items found$/m);
});

function mockJsonResponse(status: number, jsonBody: unknown) {
  return new Response(JSON.stringify(jsonBody), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installFetchMock(
  handler: (url: URL, init: RequestInit | undefined) => Promise<Response> | Response,
): () => void {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url,
    );
    return handler(url, init);
  }) as typeof fetch;

  return () => {
    globalThis.fetch = originalFetch;
  };
}

test("generateReleaseNotes renders newly added deprecation comments after all other sections", async () => {
  const restoreFetch = installFetchMock((url) => {
    if (url.pathname === "/repos/iTwin/studio/compare/v1.0.0...v1.0.1") {
      return mockJsonResponse(200, { total_commits: 1, commits: [{ sha: "abc123" }] });
    }

    if (url.pathname === "/repos/iTwin/studio/commits/abc123/pulls") {
      return mockJsonResponse(200, []);
    }

    if (url.pathname === "/repos/iTwin/studio/commits/abc123") {
      return mockJsonResponse(200, {
        files: [{
          filename: "src/legacy.ts",
          patch: "+/**\n+ * @deprecated Use createModernClient instead.\n+ */\n export function createLegacyClient() {",
        }],
      });
    }

    if (url.pathname === "/repos/iTwin/studio/contents/packages/framework/hoist-versions.json") {
      return mockJsonResponse(200, { content: "W10=", encoding: "base64" });
    }

    throw new Error(`Unexpected URL in fetch mock: ${url.toString()}`);
  });

  try {
    const result = await generateReleaseNotes({
      repoUrl: "iTwin/studio",
      fromTag: "v1.0.0",
      toTag: "v1.0.1",
      releaseType: "Prerelease",
    });

    assert.match(result.markdown, /<summary[^>]*>Deprecations<\/summary>/);
    assert.match(result.markdown, /- `src\/legacy\.ts`: `createLegacyClient\(\)` - Use createModernClient instead\./);
    assert.ok(result.markdown.indexOf("No linked Azure DevOps work items found") < result.markdown.indexOf("Deprecations"));
  } finally {
    restoreFetch();
  }
});

test("generateReleaseNotes fetches Platform Versions from the hoist-versions.json file", async () => {
  const restoreFetch = installFetchMock((url) => {
    if (url.pathname === "/repos/iTwin/studio/compare/v1.0.0...v1.0.1") {
      return mockJsonResponse(200, {
        total_commits: 0,
        commits: [],
      });
    }

    if (url.pathname === "/repos/iTwin/studio/contents/packages/framework/hoist-versions.json") {
      const content = Buffer.from(JSON.stringify([{ name: "iModelJs", version: "4.2.0" }])).toString("base64");
      return mockJsonResponse(200, { content, encoding: "base64" });
    }

    throw new Error(`Unexpected URL in fetch mock: ${url.toString()}`);
  });

  try {
    const result = await generateReleaseNotes({
      repoUrl: "iTwin/studio",
      fromTag: "v1.0.0",
      toTag: "v1.0.1",
      releaseType: "Prerelease",
    });

    assert.match(result.markdown, /<summary[^>]*>Platform Versions<\/summary>/);
    assert.match(result.markdown, /^- iModelJs: 4\.2\.0$/m);
  } finally {
    restoreFetch();
  }
});

test("generateReleaseNotes builds markdown and summary from GitHub and Azure responses", async () => {
  const restoreFetch = installFetchMock((url) => {
    if (url.pathname === "/repos/iTwin/studio/compare/v1.0.0...v1.0.1") {
      return mockJsonResponse(200, {
        total_commits: 1,
        commits: [{ sha: "abc123" }],
      });
    }

    if (url.pathname === "/repos/iTwin/studio/commits/abc123/pulls") {
      return mockJsonResponse(200, [
        {
          number: 42,
          title: "Wire new release note endpoint",
          html_url: "https://github.com/iTwin/studio/pull/42",
          merged_at: "2026-07-01T12:00:00Z",
          body: "Implements AB#101",
        },
      ]);
    }

    if (url.pathname === "/repos/iTwin/studio/commits/abc123") {
      return mockJsonResponse(200, { files: [] });
    }

    if (url.pathname === "/bentleycs/_apis/wit/workitems") {
      return mockJsonResponse(200, {
        value: [
          {
            id: 101,
            fields: {
              "System.Title": "Generate stable release notes",
              "System.WorkItemType": "Product Backlog Item",
              "System.State": "Done",
              "System.TeamProject": "iModelTechnologies",
            },
          },
        ],
      });
    }

    throw new Error(`Unexpected URL in fetch mock: ${url.toString()}`);
  });

  try {
    const result = await generateReleaseNotes({
      repoUrl: "iTwin/studio",
      fromTag: "v1.0.0",
      toTag: "v1.0.1",
      releaseType: "Prerelease",
      azureOrganization: "bentleycs",
      azureProject: "iModelTechnologies",
      azurePat: "test-pat",
    });

    assert.equal(result.summary.repo, "iTwin/studio");
    assert.equal(result.summary.pullRequestCount, 1);
    assert.equal(result.summary.workItemCount, 1);
    assert.equal(result.summary.unlinkedPullRequestCount, 0);
    assert.match(result.markdown, /<summary[^>]*>Enhancements<\/summary>/);
    assert.match(result.markdown, /\[101\]\(https:\/\/dev\.azure\.com\/bentleycs\/iModelTechnologies\/_workitems\/edit\/101\)/);
  } finally {
    restoreFetch();
  }
});

test("generateReleaseNotes sends Entra tokens as Bearer and PATs as Basic to Azure DevOps", async () => {
  const authorizationHeaders: string[] = [];
  const restoreFetch = installFetchMock((url, init) => {
    if (url.pathname === "/repos/iTwin/studio/compare/v1.0.0...v1.0.1") {
      return mockJsonResponse(200, { total_commits: 1, commits: [{ sha: "abc123" }] });
    }

    if (url.pathname === "/repos/iTwin/studio/commits/abc123/pulls") {
      return mockJsonResponse(200, [
        {
          number: 42,
          title: "Wire new release note endpoint",
          html_url: "https://github.com/iTwin/studio/pull/42",
          merged_at: "2026-07-01T12:00:00Z",
          body: "Implements AB#101",
        },
      ]);
    }

    if (url.pathname === "/repos/iTwin/studio/commits/abc123") {
      return mockJsonResponse(200, { files: [] });
    }

    if (url.pathname === "/bentleycs/_apis/wit/workitems") {
      authorizationHeaders.push(String((init?.headers as Record<string, string>).Authorization));
      return mockJsonResponse(200, {
        value: [{ id: 101, fields: { "System.State": "Done", "System.TeamProject": "iModelTechnologies" } }],
      });
    }

    throw new Error(`Unexpected URL in fetch mock: ${url.toString()}`);
  });

  const baseInput = {
    repoUrl: "iTwin/studio",
    fromTag: "v1.0.0",
    toTag: "v1.0.1",
    releaseType: "Prerelease" as const,
    azureOrganization: "bentleycs",
    azureProject: "iModelTechnologies",
  };

  try {
    await generateReleaseNotes({ ...baseInput, azurePat: "eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl" });
    await generateReleaseNotes({ ...baseInput, azurePat: "test-pat" });

    assert.deepEqual(authorizationHeaders, [
      "Bearer eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl",
      `Basic ${Buffer.from(":test-pat").toString("base64")}`,
    ]);
  } finally {
    restoreFetch();
  }
});

test("generateReleaseNotes renders a work item once even when multiple pull requests reference it", async () => {
  const restoreFetch = installFetchMock((url) => {
    if (url.pathname === "/repos/iTwin/studio/compare/v1.0.0...v1.0.1") {
      return mockJsonResponse(200, {
        total_commits: 2,
        commits: [{ sha: "abc123" }, { sha: "def456" }],
      });
    }

    if (url.pathname === "/repos/iTwin/studio/commits/abc123/pulls") {
      return mockJsonResponse(200, [
        {
          number: 42,
          title: "Wire new release note endpoint",
          html_url: "https://github.com/iTwin/studio/pull/42",
          merged_at: "2026-07-01T12:00:00Z",
          body: "Implements AB#101",
        },
      ]);
    }

    if (url.pathname === "/repos/iTwin/studio/commits/def456/pulls") {
      return mockJsonResponse(200, [
        {
          number: 43,
          title: "Follow-up fix",
          html_url: "https://github.com/iTwin/studio/pull/43",
          merged_at: "2026-07-02T12:00:00Z",
          body: "Also related to https://dev.azure.com/BentleyCS/iModelTechnologies/_workitems/edit/101",
        },
      ]);
    }

    if (url.pathname === "/repos/iTwin/studio/commits/abc123" || url.pathname === "/repos/iTwin/studio/commits/def456") {
      return mockJsonResponse(200, { files: [] });
    }

    if (url.pathname === "/bentleycs/_apis/wit/workitems") {
      return mockJsonResponse(200, {
        value: [
          {
            id: 101,
            fields: {
              "System.Title": "Generate stable release notes",
              "System.WorkItemType": "Product Backlog Item",
              "System.State": "Done",
              "System.TeamProject": "iModelTechnologies",
            },
          },
        ],
      });
    }

    throw new Error(`Unexpected URL in fetch mock: ${url.toString()}`);
  });

  try {
    const result = await generateReleaseNotes({
      repoUrl: "iTwin/studio",
      fromTag: "v1.0.0",
      toTag: "v1.0.1",
      releaseType: "Prerelease",
      azureOrganization: "bentleycs",
      azureProject: "iModelTechnologies",
      azurePat: "test-pat",
    });

    assert.equal(result.summary.workItemCount, 1);
    const occurrences = result.markdown.match(/\[101\]/g) ?? [];
    assert.equal(occurrences.length, 1);
    assert.match(result.markdown, /PRs: \[#42\].*, \[#43\]/);
  } finally {
    restoreFetch();
  }
});

test("generateReleaseNotes fails when AB references are present without Azure scope", async () => {
  const restoreFetch = installFetchMock((url) => {
    if (url.pathname === "/repos/iTwin/studio/compare/v1.0.0...v1.0.1") {
      return mockJsonResponse(200, {
        total_commits: 1,
        commits: [{ sha: "abc123" }],
      });
    }

    if (url.pathname === "/repos/iTwin/studio/commits/abc123/pulls") {
      return mockJsonResponse(200, [
        {
          number: 42,
          title: "Wire new release note endpoint",
          html_url: "https://github.com/iTwin/studio/pull/42",
          merged_at: "2026-07-01T12:00:00Z",
          body: "Implements AB#101",
        },
      ]);
    }

    if (url.pathname === "/repos/iTwin/studio/commits/abc123") {
      return mockJsonResponse(200, { files: [] });
    }

    throw new Error(`Unexpected URL in fetch mock: ${url.toString()}`);
  });

  try {
    await assert.rejects(
      generateReleaseNotes({
        repoUrl: "iTwin/studio",
        fromTag: "v1.0.0",
        toTag: "v1.0.1",
        releaseType: "Prerelease",
      }),
      /Provide both Azure organization and Azure project/,
    );
  } finally {
    restoreFetch();
  }
});

test("generateReleaseNotes fails when linked work items exist but Azure PAT is missing", async () => {
  const restoreFetch = installFetchMock((url) => {
    if (url.pathname === "/repos/iTwin/studio/compare/v1.0.0...v1.0.1") {
      return mockJsonResponse(200, {
        total_commits: 1,
        commits: [{ sha: "abc123" }],
      });
    }

    if (url.pathname === "/repos/iTwin/studio/commits/abc123/pulls") {
      return mockJsonResponse(200, [
        {
          number: 42,
          title: "Wire new release note endpoint",
          html_url: "https://github.com/iTwin/studio/pull/42",
          merged_at: "2026-07-01T12:00:00Z",
          body: "https://dev.azure.com/bentleycs/iModelTechnologies/_workitems/edit/101",
        },
      ]);
    }

    if (url.pathname === "/repos/iTwin/studio/commits/abc123") {
      return mockJsonResponse(200, { files: [] });
    }

    throw new Error(`Unexpected URL in fetch mock: ${url.toString()}`);
  });

  try {
    await assert.rejects(
      generateReleaseNotes({
        repoUrl: "iTwin/studio",
        fromTag: "v1.0.0",
        toTag: "v1.0.1",
        releaseType: "Prerelease",
      }),
      /Azure DevOps credentials are required/,
    );
  } finally {
    restoreFetch();
  }
});

test("renderMarkdown renders a Breaking Changes section stripping the prefix and colon", () => {
  const markdown = renderMarkdown({
    owner: "iTwin",
    repo: "studio",
    fromTag: "v1.0.0",
    toTag: "v1.0.1",
    releaseType: "Production",
    platformVersions: { rows: [] },
    workItems: [
      {
        id: 12,
        organization: "bentleycs",
        project: "iModelTechnologies",
        title: "Rename config option",
        type: "Feature",
        state: "Done",
        tags: [],
        url: "https://dev.azure.com/bentleycs/iModelTechnologies/_workitems/edit/12",
        pullRequests: [
          {
            number: 100,
            title: "Breaking change: Rename config option",
            url: "https://github.com/iTwin/studio/pull/100",
            mergedAt: "2026-01-01T00:00:00Z",
            body: "",
          },
        ],
      },
    ],
    unlinkedPullRequests: [
      {
        number: 101,
        title: "breaking CHANGE Drop legacy endpoint",
        url: "https://github.com/iTwin/studio/pull/101",
        mergedAt: "2026-01-02T00:00:00Z",
        body: "",
      },
      {
        number: 102,
        title: "Breaking Changes : Remove deprecated flags",
        url: "https://github.com/iTwin/studio/pull/102",
        mergedAt: "2026-01-03T00:00:00Z",
        body: "",
      },
      {
        number: 103,
        title: "Regular feature work",
        url: "https://github.com/iTwin/studio/pull/103",
        mergedAt: "2026-01-04T00:00:00Z",
        body: "",
      },
    ],
  });

  assert.match(markdown, /<summary[^>]*>Breaking Changes<\/summary>/);
  assert.match(markdown, /^- \[Rename config option\]\(https:\/\/github\.com\/iTwin\/studio\/pull\/100\)$/m);
  assert.match(markdown, /^- \[Drop legacy endpoint\]\(https:\/\/github\.com\/iTwin\/studio\/pull\/101\)$/m);
  assert.match(markdown, /^- \[Remove deprecated flags\]\(https:\/\/github\.com\/iTwin\/studio\/pull\/102\)$/m);
  assert.doesNotMatch(markdown, /Regular feature work.*Breaking Changes/s);
});

test("renderMarkdown omits the Breaking Changes section when no PR titles match", () => {
  const markdown = renderMarkdown({
    owner: "iTwin",
    repo: "studio",
    fromTag: "v1.0.0",
    toTag: "v1.0.1",
    releaseType: "Production",
    platformVersions: { rows: [] },
    workItems: [],
    unlinkedPullRequests: [
      {
        number: 200,
        title: "Fix startup regression",
        url: "https://github.com/iTwin/studio/pull/200",
        mergedAt: "2026-01-05T00:00:00Z",
        body: "",
      },
    ],
  });

  assert.doesNotMatch(markdown, /Breaking Changes/);
});

test("selectLatestTagRange compares the newest tag against the previous patch release", () => {
  assert.deepEqual(
    selectLatestTagRange(["v1.15.0", "v1.15.2", "v1.16.0", "v1.15.10", "v1.9.9", "version-compare_v0.0.1", "verify"]),
    { fromTag: "v1.15.10", toTag: "v1.16.0" },
  );
});

test("selectLatestTagRange uses the newest prerelease as the target and skips older prereleases as the base", () => {
  assert.deepEqual(
    selectLatestTagRange(["v1.11.4", "v1.11.5-rc.1", "v1.11.5-rc.10", "v1.11.5-rc.2", "v1.11.4-rc.1"]),
    { fromTag: "v1.11.4", toTag: "v1.11.5-rc.10" },
  );
});

test("selectLatestTagRange fails when no older stable release exists", () => {
  assert.throws(() => selectLatestTagRange(["v1.0.0"]), /No stable version tag older than v1\.0\.0/);
  assert.throws(() => selectLatestTagRange(["release-1"]), /No version tags/);
});
