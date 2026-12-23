import { createHmac, pbkdf2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(pbkdf2);
const maxSize = 4 * 1024 * 1024;
const lifetime = 12 * 60 * 60 * 1000;
const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const noStore = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };

function json(statusCode, payload = {}) {
  return { statusCode, headers: { ...noStore, "content-type": "application/json" }, body: JSON.stringify(payload) };
}

export async function validPasscode(passcode) {
  if (typeof passcode !== "string" || !passcode.trim() || passcode.length > 256) return false;
  // Same verifier as the existing team gate. Never accept the verifier as a token.
  const digest = await derive(passcode.trim(), "81f29ce528b017e213da5c7d706f770c", 600000, 32, "sha256");
  return timingSafeEqual(digest, Buffer.from("99a5bbc07164bb5e70f89c834bfa4515ed487d7b49aac5f1f36f7fd10fa50534", "hex"));
}

function fileType(bytes) {
  if (bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) return "application/pdf";
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "image/jpeg";
}

export function receiptHandler({ store, secret, verify = validPasscode, now = Date.now }) {
  if (!secret || secret.length < 32) throw new Error("Receipt signing key missing");
  const sign = (payload) => createHmac("sha256", secret).update(payload).digest("base64url");

  function authenticated(header) {
    const match = /^Bearer (\d{13}\.[\w-]{24})\.([\w-]{43})$/.exec(header || "");
    if (!match || Number(match[1].split(".")[0]) <= now()) return false;
    return timingSafeEqual(Buffer.from(sign(match[1])), Buffer.from(match[2]));
  }

  return async (event) => {
    try {
      if (event.routeKey === "POST /receipts/session") {
        let input;
        try { input = JSON.parse(event.body); } catch { return json(400); }
        if (!(await verify(input?.passcode))) return json(401);
        const expires = now() + lifetime;
        const payload = expires + "." + randomBytes(18).toString("base64url");
        return json(200, { token: payload + "." + sign(payload), expires });
      }
      if (!authenticated(event.headers?.authorization)) return json(401);
      if (event.routeKey === "GET /receipts") return json(200, { ids: await store.list() });

      const id = event.pathParameters?.id;
      if (!id || !idPattern.test(id)) return json(400);
      if (!(await store.isExpense(id))) return json(404);
      if (event.routeKey === "PUT /receipts/{id}") {
        if (!event.isBase64Encoded || !event.body) return json(400);
        const bytes = Buffer.from(event.body, "base64");
        if (bytes.length > maxSize) return json(413);
        const type = fileType(bytes);
        if (!type || type !== event.headers?.["content-type"]) return json(415);
        await store.put(id, bytes, type);
        return json(201);
      }
      if (event.routeKey === "GET /receipts/{id}") {
        const bytes = await store.get(id);
        const type = fileType(bytes);
        if (!type) return json(415);
        return {
          statusCode: 200,
          headers: { ...noStore, "content-type": type, "content-disposition": "attachment" },
          isBase64Encoded: true, body: bytes.toString("base64"),
        };
      }
      return json(404);
    } catch (error) {
      if (error.name === "NoSuchKey") return json(404);
      if (["PreconditionFailed", "ConditionalRequestConflict"].includes(error.name)) return json(409);
      console.error("Receipt request failed", error.name);
      return json(500);
    }
  };
}
