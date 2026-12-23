import { test } from "node:test";
import assert from "node:assert/strict";
import { receiptHandler, validPasscode } from "./service.mjs";

const pdf = Buffer.from("%PDF-1.4\n%%EOF");
const login = { routeKey: "POST /receipts/session", body: JSON.stringify({ passcode: "sample" }) };
async function setup() {
  const files = new Map();
  let time = 1800000000000;
  const store = {
    isExpense: async id => id === "expense-1",
    put: async (id, data) => {
      if (files.has(id)) throw Object.assign(new Error(), { name: "PreconditionFailed" });
      files.set(id, data);
    },
    list: async () => Array.from(files.keys()),
    get: async id => files.get(id),
  };
  const handle = receiptHandler({ store, verify: value => value === "sample", secret: "s".repeat(64), now: () => time });
  const session = await handle(login);
  const headers = { authorization: "Bearer " + JSON.parse(session.body).token, "content-type": "application/pdf" };
  const list = { routeKey: "GET /receipts", headers };
  const get = { routeKey: "GET /receipts/{id}", headers, pathParameters: { id: "expense-1" } };
  const put = { ...get, routeKey: "PUT /receipts/{id}", isBase64Encoded: true, body: pdf.toString("base64") };
  return { handle, list, get, put, files, expire: () => { time += 43200000; } };
}

test("objects and indexes require a valid, unexpired team session", async () => {
  const { handle, list, get, put, expire, files } = await setup();
  assert.equal(await validPasscode(""), false);
  assert.equal((await handle({ ...login, body: "{}" })).statusCode, 401);
  for (const event of [get, put, list]) {
    assert.equal((await handle({ ...event, headers: {} })).statusCode, 401);
  }
  const modified = list.headers.authorization.replace(/Bearer \d/, "Bearer 9");
  assert.equal((await handle({ ...list, headers: { authorization: modified } })).statusCode, 401);
  expire();
  assert.equal((await handle(put)).statusCode, 401);
  assert.equal(files.size, 0);
});

test("receipt stays separate, downloads unchanged, cannot overwrite the first file", async () => {
  const { handle, list, get, put } = await setup();
  assert.equal((await handle(put)).statusCode, 201);
  assert.equal((await handle(put)).statusCode, 409);
  assert.deepEqual(JSON.parse((await handle(list)).body), { ids: ["expense-1"] });
  const result = await handle(get);
  assert.equal(result.statusCode, 200);
  assert.equal(result.headers["content-type"], "application/pdf");
  assert.match(result.headers["cache-control"], /no-store/);
  assert.equal(result.isBase64Encoded, true);
  assert.deepEqual(Buffer.from(result.body, "base64"), pdf);
});

test("rejects unlinked, oversized, mislabelled and invalid attachments", async () => {
  const { handle, put, files } = await setup();
  for (const [overrides, status] of [
    [{ pathParameters: { id: "../backup" } }, 400],
    [{ pathParameters: { id: "other" } }, 404],
    [{ headers: { ...put.headers, "content-type": "image/png" } }, 415],
    [{ body: Buffer.from("<html>").toString("base64") }, 415],
    [{ body: Buffer.alloc(4 * 1024 * 1024 + 1).toString("base64") }, 413],
  ]) assert.equal((await handle({ ...put, ...overrides })).statusCode, status);
  assert.equal(files.size, 0);
});
