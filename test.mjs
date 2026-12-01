import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./server.mjs";

async function withServer(run) {
  const server = createApp();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

async function post(baseUrl, body, raw = false) {
  return fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: raw ? body : JSON.stringify(body),
  });
}

test("AI timeout returns manual_review with no stale draft", async () => {
  await withServer(async (baseUrl) => {
    const response = await post(baseUrl, { text: "[timeout] проверьте доставку" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      status: "manual_review",
      topic: null,
      draft: null,
    });
  });
});

test("malformed AI JSON and invalid AI fields return manual_review", async (t) => {
  await withServer(async (baseUrl) => {
    for (const text of ["[bad-json] заявка", "[bad-topic] заявка", "[empty-draft] заявка"]) {
      await t.test(text, async () => {
        const response = await post(baseUrl, { text });
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), {
          status: "manual_review",
          topic: null,
          draft: null,
        });
      });
    }
  });
});

test("empty and malformed request bodies return HTTP 400", async () => {
  await withServer(async (baseUrl) => {
    for (const [body, raw] of [[{ text: "   " }, false], [{}, false], ["{broken", true]]) {
      const response = await post(baseUrl, body, raw);
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { status: "invalid_input" });
    }
  });
});

test("valid request returns a trimmed draft and allowed topic", async () => {
  await withServer(async (baseUrl) => {
    const response = await post(baseUrl, { text: "Подскажите стоимость доставки" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      status: "ready",
      topic: "pricing",
      draft: "Спасибо за обращение. Уточним детали заявки.",
    });
  });
});
