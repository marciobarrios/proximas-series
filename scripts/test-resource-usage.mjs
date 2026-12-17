import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = process.cwd();
const temp = await mkdtemp(path.join(tmpdir(), "series-cache-test-"));
const log = path.join(temp, "tmdb.log");
const state = path.join(temp, "state.json");
const port = process.env.TEST_PORT ?? "3107";
const base = `http://127.0.0.1:${port}`;
const env = {
  ...process.env,
  TMDB_API_KEY: "fixture-only",
  NEXT_PUBLIC_SUPABASE_URL: "https://fixture.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture-only",
  NEXT_FONT_GOOGLE_MOCKED_RESPONSES: path.join(root, "scripts/fixtures/fonts.cjs"),
  TMDB_FIXTURE_LOG: log,
  TMDB_FIXTURE_STATE: state,
  ALLOWED_EMAILS: "owner@example.test",
};

// A Supabase session cookie as @supabase/ssr stores it. The fixture accepts the
// token's own claims, so the email decides whether the proxy lets it through.
function sessionCookie(email) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const access_token = [encode({ alg: "HS256", typ: "JWT" }),
    encode({ sub: "fixture-user", email, aud: "authenticated", role: "authenticated", exp }),
    "fixture"].join(".");
  const session = { access_token, refresh_token: "fixture", token_type: "bearer",
    expires_in: 3600, expires_at: exp, user: { id: "fixture-user", email } };
  return `sb-fixture-auth-token=base64-${encode(session)}`;
}
const ownerCookie = sessionCookie("owner@example.test");
const next = path.join(root, "node_modules/next/dist/bin/next");
let server;
let output = "";

// Signed in as the allowed owner unless `anonymous` is set.
async function request(route, { anonymous, ...options } = {}) {
  const extra = options.headers?.Cookie;
  const cookie = anonymous ? extra : [ownerCookie, extra].filter(Boolean).join("; ");
  return fetch(new URL(route, base), {
    ...options,
    headers: { ...options.headers, ...(cookie ? { Cookie: cookie } : {}) },
    redirect: "manual", signal: AbortSignal.timeout(15_000),
  });
}

try {
  await writeFile(state, JSON.stringify({ advanceMs: 0, fail: false }));
  // Isolate the fixture cache from a developer's normal build and API data.
  await rm(path.join(root, ".next"), { recursive: true, force: true });
  const build = spawn(process.execPath, [next, "build", "--webpack"], {
    env, stdio: "inherit",
  });
  assert.equal((await once(build, "exit"))[0], 0, "Production build must pass");
  server = spawn(process.execPath, [
    "--import", path.join(root, "scripts/fixtures/tmdb.mjs"), next, "start", "-p", port,
  ], { env, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", (chunk) => { output += chunk; });
  server.stderr.on("data", (chunk) => { output += chunk; });
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) throw new Error(output);
    try {
      ready = (await request("/robots.txt", { anonymous: true })).ok;
      if (ready) break;
    } catch {}
    await delay(100);
  }
  assert.ok(ready, `Server did not start: ${output}`);

  // The whole app is private: anonymous and other accounts never reach TMDB.
  for (const cookie of [undefined, "sb-test-auth-token=invalid-test-session",
    sessionCookie("someone@example.test")]) {
    const headers = cookie ? { Cookie: cookie } : {};
    for (const route of ["/", "/mis-series", "/serie/37636"]) {
      const response = await request(route, { anonymous: true, headers });
      assert.equal(response.status, 307, `${route} must require the owner's session`);
      assert.match(response.headers.get("location"), /\/login(?:\?error=forbidden)?$/);
    }
    for (const route of ["/api/tmdb/show/37636", "/api/tmdb/trending", "/api/tmdb/search?q=fixture"]) {
      const response = await request(route, { anonymous: true, headers });
      assert.equal(response.status, 401, `${route} must require the owner's session`);
    }
  }
  const forbidden = await request("/serie/37636", { anonymous: true,
    headers: { Cookie: sessionCookie("someone@example.test") } });
  assert.match(forbidden.headers.get("location"), /\/login\?error=forbidden$/);
  assert.match(forbidden.headers.get("set-cookie") ?? "", /sb-fixture-auth-token=;.*(?:Max-Age=0|Expires=Thu, 01 Jan 1970)/i,
    "A session for another account must be cleared");
  // Another account's session would have its cookies cleared if the proxy ran.
  for (const options of [{ anonymous: true }, {},
    { anonymous: true, headers: { Cookie: sessionCookie("someone@example.test") } }]) {
    const login = await request("/login", options);
    assert.equal(login.status, 200);
    assert.match(await login.text(), /Iniciar sesi/);
    assert.equal(login.headers.get("set-cookie"), null,
      "/login must not run the proxy: it is static and served without a function");
    assert.match(login.headers.get("x-nextjs-cache") ?? "", /HIT/,
      "/login must be prerendered so scrapers redirected there cost no invocation");
  }
  assert.equal((await request("/robots.txt", { anonymous: true })).status, 200);
  await assert.rejects(readFile(log, "utf8"), "Gated requests must not call TMDB");

  const first = await request("/serie/37636");
  const html = await first.text();
  assert.equal(first.status, 200);
  assert.match(html, /Cache fixture/);
  assert.match(html, /Fixture episode/);
  assert.equal(first.headers.get("x-nextjs-cache"), null,
    "Show pages must not be ISR entries: every distinct ID would be a write");
  assert.match(first.headers.get("cache-control") ?? "", /private|no-store/,
    "Show pages must not be stored by shared caches (errors stream as 200)");

  for (const options of [{ method: "HEAD" },
    { headers: { Cookie: "sb-test-auth-token=invalid-test-session" } },
    { headers: { RSC: "1", "Next-Router-Prefetch": "1" } },
    { headers: { "User-Agent": "bingbot/2.0" } }]) {
    let response = await request("/serie/37636", options);
    if (options.headers?.RSC) {
      // Next redirects an RSC request without the `_rsc` cache-busting hash to
      // the hashed URL. The client router sends it, so follow that once.
      assert.equal(response.status, 307);
      assert.equal(response.headers.get("set-cookie"), null);
      const location = new URL(response.headers.get("location"), base);
      assert.match(location.search, /^\?_rsc=/);
      await response.text();
      response = await request(location.pathname + location.search, options);
    }
    await response.text();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("set-cookie"), null,
      "Public show pages must never refresh a user's session");
    if (options.headers?.RSC) {
      assert.match(response.headers.get("content-type"), /text\/x-component/);
    }
  }

  const callsAfterFirst = await readFile(log, "utf8");

  for (const id of ["37636junk", "037636", "-1", "0", "1e3", "9007199254740992"]) {
    assert.equal((await request(`/api/tmdb/show/${id}`)).status, 400);
    const invalidPage = await request(`/serie/${id}`);
    const body = await invalidPage.text();
    assert.ok(invalidPage.status === 404 || body.includes("NEXT_HTTP_ERROR_FALLBACK;404"));
  }
  assert.equal(await readFile(log, "utf8"), callsAfterFirst,
    "Invalid IDs must not create upstream requests or duplicate show entries");

  const api = await request("/api/tmdb/show/37636");
  assert.equal(api.status, 200);
  assert.match(api.headers.get("cache-control"), /s-maxage=86400/);
  assert.equal((await api.json()).name, "Cache fixture");
  assert.equal(api.headers.get("set-cookie"), null);
  const search = await request("/api/tmdb/search?q=fixture");
  assert.match(search.headers.get("cache-control"), /s-maxage=3600/);
  assert.equal((await search.json()).results[0].name, "Cache fixture");

  const rolloutCheck = spawn(process.execPath, [path.join(root, "scripts/check-public-cache.mjs")], {
    env: { ...env, BASE_URL: base, SHOW_ID: "37636", SESSION_COOKIE: ownerCookie },
    stdio: "inherit",
  });
  assert.equal((await once(rolloutCheck, "exit"))[0], 0,
    "The rollout check must also work against a local production origin");

  // Only bounded lookups (trending) may persist; per-show data must not.
  const files = await readdir(path.join(root, ".next/cache/fetch-cache")).catch(() => []);
  let cacheBytes = 0;
  for (const file of files) {
    const content = await readFile(path.join(root, ".next/cache/fetch-cache", file), "utf8");
    const entry = JSON.parse(content);
    // fetch() stores base64 bodies; unstable_cache stores JSON directly.
    const decoded = entry.data?.headers
      ? Buffer.from(entry.data.body, "base64").toString()
      : entry.data?.body ?? content;
    assert.doesNotMatch(decoded, /UNUSED_TMDB_PAYLOAD/,
      "Unused provider data must be removed BEFORE writing to the data cache");
    cacheBytes += Buffer.byteLength(content);
  }
  console.log(`Persisted fixture data: ${cacheBytes} bytes in ${files.length} entries`);
  assert.ok(files.length <= 1,
    "Show detail and season data must not create persistent cache entries per ID");
  assert.ok(cacheBytes < 16_384, "Fixture data must fit in a small cache payload");
  const isrDir = path.join(root, ".next/server/app/serie");
  const isrPages = (await readdir(isrDir).catch(() => []))
    .filter((name) => name !== "[id]" && !name.startsWith("[id]."));
  assert.deepEqual(isrPages, [], "Visited show pages must not be written as ISR entries");

  const missing = await request("/api/tmdb/show/999999999");
  assert.equal(missing.status, 404);
  const failure = await request("/serie/999999998");
  const failureBody = await failure.text();
  assert.ok(failure.status === 500 || /digest/.test(failureBody),
    "Temporary TMDB failures must render an error");
  assert.ok(!failureBody.includes("NEXT_HTTP_ERROR_FALLBACK;404"),
    "Temporary TMDB failures must not become a cacheable 404");

  console.log("PASS: owner-only access, no per-show ISR/data writes, compact data, IDs, API policies, provider failures.");
} finally {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await once(server, "exit");
  }
  await rm(temp, { recursive: true, force: true });
  // Never leave a fixture build that could accidentally be deployed.
  await rm(path.join(root, ".next"), { recursive: true, force: true });
}
