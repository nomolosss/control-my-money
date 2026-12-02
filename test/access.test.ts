import assert from "node:assert/strict";
import test from "node:test";
import { authorize, type AccessEnv } from "../lib/access.ts";

const TEAM = "expenses";
const AUD = "aud-1";
const ISSUER = "https://expenses.cloudflareaccess.com";
const CERTS = `${ISSUER}/cdn-cgi/access/certs`;

const pair = await crypto.subtle.generateKey(
  {
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  },
  true,
  ["sign", "verify"],
);
const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);

function env(overrides: AccessEnv = {}): AccessEnv {
  return { ACCESS_TEAM: TEAM, ACCESS_AUD: AUD, ...overrides };
}

function certs(): typeof fetch {
  return async (input) => {
    const url = input instanceof Request ? input.url : input instanceof URL ? input.href : String(input);
    assert.equal(url, CERTS);
    return Response.json({ keys: [publicJwk] });
  };
}

function request(jwt?: string): Request {
  const headers = new Headers();
  if (jwt !== undefined) headers.set("Cf-Access-Jwt-Assertion", jwt);
  return new Request("https://expenses.example/", { headers });
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function future(): number {
  return Math.floor(Date.now() / 1000) + 600;
}

async function token(payload: Record<string, unknown>, header: Record<string, unknown> = { alg: "RS256" }): Promise<string> {
  const encodedHeader = base64url(new TextEncoder().encode(JSON.stringify(header)));
  const encodedPayload = base64url(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = new Uint8Array(
    await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`)),
  );
  return `${encodedHeader}.${encodedPayload}.${base64url(signature)}`;
}

async function assertDenied(result: Response | null) {
  assert.ok(result instanceof Response);
  assert.equal(result.status, 401);
  assert.deepEqual(await result.json(), { error: "unauthorized" });
}

test("a missing Cf-Access-Jwt-Assertion header is 401", async () => {
  await assertDenied(await authorize(request(), env(), certs()));
});

test("ACCESS_DEV_BYPASS=1 allows a request with no header and does not read a JWT", async () => {
  let called = false;
  const fetchImpl: typeof fetch = async () => {
    called = true;
    throw new Error("certs should not be fetched");
  };
  assert.equal(await authorize(request(), env({ ACCESS_DEV_BYPASS: "1" }), fetchImpl), null);
  assert.equal(await authorize(request("not-a-jwt"), env({ ACCESS_DEV_BYPASS: "1" }), fetchImpl), null);
  assert.equal(called, false);
});

test("ACCESS_DEV_BYPASS unset is 401, not an implicit allow", async () => {
  const unset: AccessEnv = { ACCESS_TEAM: TEAM, ACCESS_AUD: AUD };
  await assertDenied(await authorize(request(), unset, certs()));
});

test("any bypass value other than 1 is 401", async () => {
  await assertDenied(await authorize(request(), env({ ACCESS_DEV_BYPASS: "true" }), certs()));
  await assertDenied(await authorize(request(), env({ ACCESS_DEV_BYPASS: "" }), certs()));
  await assertDenied(await authorize(request(), env({ ACCESS_DEV_BYPASS: " 1" }), certs()));
});

test("a signed token with exp in the past is 401", async () => {
  const jwt = await token({ iss: ISSUER, aud: AUD, exp: Math.floor(Date.now() / 1000) - 10 });
  await assertDenied(await authorize(request(jwt), env(), certs()));
});

test("a signed token with no exp is 401", async () => {
  const jwt = await token({ iss: ISSUER, aud: AUD });
  await assertDenied(await authorize(request(jwt), env(), certs()));
});

test("a signed token whose aud is other is 401", async () => {
  const jwt = await token({ iss: ISSUER, aud: "other", exp: future() });
  await assertDenied(await authorize(request(jwt), env(), certs()));
});

test("a signed token with iss, aud, and a future exp is allowed", async () => {
  const jwt = await token({ iss: ISSUER, aud: AUD, exp: future() });
  assert.equal(await authorize(request(jwt), env(), certs()), null);
});

test("aud may be an array that contains ACCESS_AUD", async () => {
  const allowed = await token({ iss: ISSUER, aud: ["other", AUD], exp: future() });
  assert.equal(await authorize(request(allowed), env(), certs()), null);

  const rejected = await token({ iss: ISSUER, aud: ["other", "aud-10"], exp: future() });
  await assertDenied(await authorize(request(rejected), env(), certs()));
});

test("iss must equal the team Access issuer", async () => {
  const jwt = await token({ iss: "https://other.cloudflareaccess.com", aud: AUD, exp: future() });
  await assertDenied(await authorize(request(jwt), env(), certs()));
});

test("an empty ACCESS_TEAM or ACCESS_AUD is 401 and does not fetch certs", async () => {
  const jwt = await token({ iss: ISSUER, aud: AUD, exp: future() });
  let called = false;
  const fetchImpl: typeof fetch = async () => {
    called = true;
    return Response.json({ keys: [publicJwk] });
  };
  await assertDenied(await authorize(request(jwt), { ACCESS_TEAM: "", ACCESS_AUD: AUD }, fetchImpl));
  await assertDenied(await authorize(request(jwt), { ACCESS_AUD: AUD }, fetchImpl));
  await assertDenied(await authorize(request(jwt), { ACCESS_TEAM: TEAM, ACCESS_AUD: "" }, fetchImpl));
  await assertDenied(await authorize(request(jwt), { ACCESS_TEAM: TEAM }, fetchImpl));
  assert.equal(called, false);
});

test("a token signed by a different key is 401", async () => {
  const other = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const encodedHeader = base64url(new TextEncoder().encode(JSON.stringify({ alg: "RS256" })));
  const encodedPayload = base64url(new TextEncoder().encode(JSON.stringify({ iss: ISSUER, aud: AUD, exp: future() })));
  const signature = new Uint8Array(
    await crypto.subtle.sign("RSASSA-PKCS1-v1_5", other.privateKey, new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`)),
  );
  const jwt = `${encodedHeader}.${encodedPayload}.${base64url(signature)}`;
  await assertDenied(await authorize(request(jwt), env(), certs()));
});
