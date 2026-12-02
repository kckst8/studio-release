import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// Well-known Entra application ID for Azure DevOps.
const AZURE_DEVOPS_RESOURCE_ID = "499b84ac-1321-427f-aa17-267ca6975798";
const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;

export type CredentialSource = "env" | "cli";

export interface ResolvedCredential {
  token: string;
  source: CredentialSource;
}

interface AzAccessTokenResponse {
  accessToken?: string;
  expires_on?: number;
  expiresOn?: string;
}

let cachedAzureToken: { token: string; expiresAtMs: number } | undefined;

async function runCli(command: string, args: string[]): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync(command, args, { timeout: 30_000 });
    return stdout.trim() || undefined;
  } catch {
    // CLI missing, not signed in, or timed out; callers treat this as "no credential".
    return undefined;
  }
}

export async function resolveGitHubToken(): Promise<ResolvedCredential | undefined> {
  const envToken = process.env.GITHUB_PAT?.trim();
  if (envToken) {
    return { token: envToken, source: "env" };
  }

  const cliToken = await runCli("gh", ["auth", "token"]);
  return cliToken ? { token: cliToken, source: "cli" } : undefined;
}

export async function resolveAzureDevOpsToken(): Promise<ResolvedCredential | undefined> {
  const envToken = process.env.ADO_PAT?.trim();
  if (envToken) {
    return { token: envToken, source: "env" };
  }

  if (cachedAzureToken && cachedAzureToken.expiresAtMs - TOKEN_REFRESH_MARGIN_MS > Date.now()) {
    return { token: cachedAzureToken.token, source: "cli" };
  }

  const output = await runCli("az", [
    "account",
    "get-access-token",
    "--resource",
    AZURE_DEVOPS_RESOURCE_ID,
    "--output",
    "json",
  ]);
  if (!output) {
    return undefined;
  }

  let parsed: AzAccessTokenResponse;
  try {
    parsed = JSON.parse(output) as AzAccessTokenResponse;
  } catch {
    return undefined;
  }

  if (!parsed.accessToken) {
    return undefined;
  }

  const expiresAtMs = parsed.expires_on
    ? parsed.expires_on * 1000
    : parsed.expiresOn
      ? Date.parse(parsed.expiresOn)
      : Date.now();
  cachedAzureToken = { token: parsed.accessToken, expiresAtMs: Number.isNaN(expiresAtMs) ? Date.now() : expiresAtMs };
  return { token: parsed.accessToken, source: "cli" };
}
