import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { config as loadDotEnv } from "dotenv";

import { generateReleaseNotes, normalizeRepoUrl } from "./generator.js";
import { GenerateReleaseNotesInput } from "./types.js";

loadDotEnv({ path: ".env.local" });

const PORT = Number(process.env.PORT ?? 3001);
const PUBLIC_DIR = path.resolve(process.cwd(), "public");

const CONTENT_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "application/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
]);

function buildGitHubHeaders(token?: string): HeadersInit {
  return {
    Accept: "application/vnd.github+json",
    "User-Agent": "release-notes-generator",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function readApiErrorMessage(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as { message?: string };
    return payload.message ?? response.statusText;
  } catch {
    return response.statusText;
  }
}

async function getGitHubAccessDebug(repoInput: string) {
  const token = process.env.GITHUB_PAT?.trim();
  const { owner, repo } = normalizeRepoUrl(repoInput);
  const repoApiUrl = `https://api.github.com/repos/${owner}/${repo}`;

  const userResponse = token
    ? await fetch("https://api.github.com/user", { headers: buildGitHubHeaders(token) })
    : undefined;
  const repoResponse = await fetch(repoApiUrl, { headers: buildGitHubHeaders(token) });

  let authenticatedUser: string | undefined;
  if (userResponse?.ok) {
    try {
      const payload = (await userResponse.json()) as { login?: string };
      authenticatedUser = payload.login;
    } catch {
      authenticatedUser = undefined;
    }
  }

  const repoErrorMessage = repoResponse.ok ? undefined : await readApiErrorMessage(repoResponse);
  const oauthScopes = repoResponse.headers.get("x-oauth-scopes") ?? "";
  const acceptedOauthScopes = repoResponse.headers.get("x-accepted-oauth-scopes") ?? "";

  let diagnosis = "Repository access looks good.";
  if (!token) {
    diagnosis = "GITHUB_PAT is not set in .env.local.";
  } else if (!userResponse?.ok) {
    diagnosis = "GITHUB_PAT is present but authentication failed; verify or rotate the token.";
  } else if (!repoResponse.ok && repoResponse.status === 404) {
    diagnosis = "Authenticated token cannot access this repository slug. Verify owner/repo and org authorization (for example SSO or fine-grained repo selection).";
  } else if (!repoResponse.ok) {
    diagnosis = `Repository request failed with ${repoResponse.status}.`;
  }

  return {
    repo: `${owner}/${repo}`,
    githubPatPresent: Boolean(token),
    authenticatedUser,
    userStatus: userResponse?.status ?? null,
    repoStatus: repoResponse.status,
    repoStatusText: repoResponse.statusText,
    repoErrorMessage,
    oauthScopes,
    acceptedOauthScopes,
    diagnosis,
  };
}

async function readJsonBody<T>(request: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  const rawBody = Buffer.concat(chunks).toString("utf8");
  return JSON.parse(rawBody) as T;
}

function writeJson(response: ServerResponse, statusCode: number, body: unknown) {
  response.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function serveStaticFile(requestPath: string, response: ServerResponse) {
  const relativePath = requestPath === "/" ? "/index.html" : requestPath;
  const filePath = path.resolve(PUBLIC_DIR, `.${relativePath}`);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    writeJson(response, 403, { error: "Forbidden" });
    return;
  }

  try {
    const file = await readFile(filePath);
    const extension = path.extname(filePath);
    response.writeHead(200, { "Content-Type": CONTENT_TYPES.get(extension) ?? "application/octet-stream" });
    response.end(file);
  } catch {
    writeJson(response, 404, { error: "Not found" });
  }
}

const server = createServer(async (request, response) => {
  if (!request.url || !request.method) {
    writeJson(response, 400, { error: "Invalid request" });
    return;
  }

  const requestUrl = new URL(request.url, `http://${request.headers.host ?? "localhost"}`);

  if (request.method === "GET" && requestUrl.pathname === "/api/health") {
    writeJson(response, 200, { ok: true });
    return;
  }

  if (request.method === "GET" && requestUrl.pathname === "/api/debug/github-access") {
    const repoInput = requestUrl.searchParams.get("repo")?.trim() || "iTwin/studio";

    try {
      const debug = await getGitHubAccessDebug(repoInput);
      writeJson(response, 200, debug);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected error";
      writeJson(response, 400, { error: message });
    }

    return;
  }

  if (request.method === "POST" && requestUrl.pathname === "/api/generate") {
    try {
      const payload = await readJsonBody<GenerateReleaseNotesInput>(request);
      const input: GenerateReleaseNotesInput = { ...payload };
      const githubToken = process.env.GITHUB_PAT?.trim();
      const azurePat = process.env.ADO_PAT?.trim();
      const azureOrganization = process.env.AZURE_ORGANIZATION?.trim();
      const azureProject = process.env.AZURE_PROJECT?.trim();

      if (githubToken) {
        input.githubToken = githubToken;
      }
      if (azurePat) {
        input.azurePat = azurePat;
      }
      if (!input.azureOrganization?.trim() && azureOrganization) {
        input.azureOrganization = azureOrganization;
      }
      if (!input.azureProject?.trim() && azureProject) {
        input.azureProject = azureProject;
      }

      const result = await generateReleaseNotes(input);
      writeJson(response, 200, result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected error";
      writeJson(response, 400, { error: message });
    }
    return;
  }

  if (request.method === "GET") {
    await serveStaticFile(requestUrl.pathname, response);
    return;
  }

  writeJson(response, 405, { error: "Method not allowed" });
});

server.listen(PORT, () => {
  console.log(`Release notes app running at http://localhost:${PORT}`);
});
