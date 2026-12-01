import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { classify } from "./mock-ai.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));
const MODEL_TIMEOUT_MS = 300;
const ALLOWED_TOPICS = new Set(["delivery", "pricing", "other"]);

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function manualReview(response) {
  return json(response, 200, {
    status: "manual_review",
    topic: null,
    draft: null,
  });
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function classifyWithTimeout(text) {
  const controller = new AbortController();
  let timeout;
  try {
    return await Promise.race([
      classify(text, { signal: controller.signal }),
      new Promise((_, reject) => {
        timeout = setTimeout(() => {
          controller.abort();
          reject(new Error("AI request timed out"));
        }, MODEL_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

async function handleTriage(request, response) {
  let payload;
  try {
    payload = await readJson(request);
  } catch {
    return json(response, 400, { status: "invalid_input" });
  }

  if (
    payload === null ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    typeof payload.text !== "string" ||
    payload.text.trim().length === 0
  ) {
    return json(response, 400, { status: "invalid_input" });
  }

  try {
    const raw = await classifyWithTimeout(payload.text.trim());
    const result = JSON.parse(raw);
    const topic = typeof result?.topic === "string" ? result.topic.trim() : "";
    const draft = typeof result?.draft === "string" ? result.draft.trim() : "";

    if (!ALLOWED_TOPICS.has(topic) || draft.length === 0) {
      return manualReview(response);
    }

    return json(response, 200, { status: "ready", topic, draft });
  } catch {
    return manualReview(response);
  }
}

export function createApp() {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }
    if (request.method !== "POST" || request.url !== "/api/triage") {
      return json(response, 404, { status: "not_found" });
    }
    await handleTriage(request, response);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createApp().listen(Number(process.env.PORT || 3000), "127.0.0.1", () => {
    console.log(`Server listening on http://127.0.0.1:${process.env.PORT || 3000}`);
  });
}
