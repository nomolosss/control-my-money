export type AccessEnv = {
  ACCESS_TEAM?: string;
  ACCESS_AUD?: string;
  ACCESS_DEV_BYPASS?: string;
};

export async function authorize(
  request: Request,
  env: AccessEnv,
  fetchImpl?: typeof fetch,
): Promise<Response | null> {
  if (env.ACCESS_DEV_BYPASS === "1") return null;
  try {
    return await check(request, env, fetchImpl ?? fetch);
  } catch {
    return unauthorized();
  }
}

async function check(request: Request, env: AccessEnv, fetchImpl: typeof fetch): Promise<Response | null> {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return unauthorized();
  const team = env.ACCESS_TEAM;
  const audience = env.ACCESS_AUD;
  if (!team || !audience) return unauthorized();

  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => part === "")) return unauthorized();
  const header = decodeRecord(parts[0]);
  const payload = decodeRecord(parts[1]);
  if (!header || !payload || header.alg !== "RS256") return unauthorized();

  const keys = await loadKeys(team, fetchImpl);
  if (!keys) return unauthorized();
  const signature = decodeBase64Url(parts[2]);
  if (!signature) return unauthorized();
  const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  if (!(await signatureMatches(signed, signature, keys))) return unauthorized();

  if (payload.iss !== `https://${team}.cloudflareaccess.com`) return unauthorized();
  if (!audienceContains(payload.aud, audience)) return unauthorized();
  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || payload.exp <= Date.now() / 1000) {
    return unauthorized();
  }
  return null;
}

function unauthorized(): Response {
  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function loadKeys(team: string, fetchImpl: typeof fetch): Promise<JsonWebKey[] | null> {
  const response = await fetchImpl(`https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`);
  if (!response.ok) return null;
  const body: unknown = await response.json();
  if (!isRecord(body) || !Array.isArray(body.keys)) return null;
  const keys = body.keys.flatMap((key) => {
    const jwk = publicRsaJwk(key);
    return jwk ? [jwk] : [];
  });
  return keys;
}

function publicRsaJwk(value: unknown): JsonWebKey | null {
  if (!isRecord(value) || value.kty !== "RSA") return null;
  if (value.alg !== undefined && value.alg !== "RS256") return null;
  if (typeof value.n !== "string" || typeof value.e !== "string") return null;
  return { kty: "RSA", n: value.n, e: value.e, alg: "RS256" };
}

async function signatureMatches(data: Uint8Array, signature: Uint8Array, keys: JsonWebKey[]): Promise<boolean> {
  for (const jwk of keys) {
    try {
      const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
      if (await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, data)) return true;
    } catch {
      continue;
    }
  }
  return false;
}

function audienceContains(aud: unknown, expected: string): boolean {
  if (typeof aud === "string") return aud === expected;
  if (!Array.isArray(aud)) return false;
  return aud.some((item) => item === expected);
}

function decodeRecord(segment: string): Record<string, unknown> | null {
  const bytes = decodeBase64Url(segment);
  if (!bytes) return null;
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function decodeBase64Url(segment: string): Uint8Array | null {
  if (segment.length % 4 === 1 || !/^[A-Za-z0-9_-]+$/.test(segment)) return null;
  try {
    const padded = segment + "=".repeat((4 - (segment.length % 4)) % 4);
    const binary = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
