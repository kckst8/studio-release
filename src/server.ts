import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { config as loadDotEnv } from "dotenv";

import { generateReleaseNotes } from "./generator.js";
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

  if (request.method === "POST" && requestUrl.pathname === "/api/generate") {
    try {
      const payload = await readJsonBody<GenerateReleaseNotesInput>(request);
      const input: GenerateReleaseNotesInput = { ...payload };
      const githubToken = process.env.GITHUB_PAT?.trim();
      const azurePat = process.env.ADO_PAT?.trim();

      if (githubToken) {
        input.githubToken = githubToken;
      }
      if (azurePat) {
        input.azurePat = azurePat;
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
