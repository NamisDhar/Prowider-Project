import crypto from "node:crypto";

export const TEST_TOOLS_HEADER = "x-test-tools-secret";
export const TEST_TOOLS_COOKIE = "prowider_test_tools_secret";
export const WEBHOOK_SIGNATURE_HEADER = "x-webhook-signature";

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseCookieHeader(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) {
      return decodeURIComponent(rest.join("="));
    }
  }
  return null;
}

export function verifyTestToolsSecret(req: Request): {
  ok: boolean;
  status: number;
  error?: string;
} {
  const configuredSecret = process.env.TEST_TOOLS_SECRET;
  if (!configuredSecret) {
    return {
      ok: false,
      status: 500,
      error: "TEST_TOOLS_SECRET is not configured on the server.",
    };
  }

  const headerSecret = req.headers.get(TEST_TOOLS_HEADER);
  const cookieSecret = parseCookieHeader(req.headers.get("cookie"), TEST_TOOLS_COOKIE);
  const provided = headerSecret ?? cookieSecret;

  if (!provided || !timingSafeEqualString(provided, configuredSecret)) {
    return {
      ok: false,
      status: 401,
      error: "Unauthorized: valid TEST_TOOLS_SECRET required.",
    };
  }

  return { ok: true, status: 200 };
}

export function computeWebhookSignature(rawBody: string, secret?: string): string {
  const signingSecret = secret ?? process.env.WEBHOOK_SECRET;
  if (!signingSecret) {
    throw new Error("WEBHOOK_SECRET is not configured on the server.");
  }
  return crypto.createHmac("sha256", signingSecret).update(rawBody, "utf8").digest("hex");
}

export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret?: string
): boolean {
  const signingSecret = secret ?? process.env.WEBHOOK_SECRET;
  if (!signingSecret || !signatureHeader) {
    return false;
  }

  const normalized = signatureHeader.startsWith("sha256=")
    ? signatureHeader.slice("sha256=".length).trim()
    : signatureHeader.trim();

  if (!/^[a-fA-F0-9]+$/.test(normalized)) {
    return false;
  }

  const expectedHex = computeWebhookSignature(rawBody, signingSecret);
  const providedBuf = Buffer.from(normalized, "hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");

  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}
