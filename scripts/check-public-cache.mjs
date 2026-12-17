import assert from "node:assert/strict";

// Run against `next start` or a deployment, never `next dev`.
const base = process.env.BASE_URL ?? "http://localhost:3000";
const showId = process.env.SHOW_ID ?? "37636";
// The app is private. SESSION_COOKIE is the owner's Supabase session cookie
// (`name=value`, copied from the browser) and is sent with every request.
const sessionCookie = process.env.SESSION_COOKIE;
assert.ok(sessionCookie, "Set SESSION_COOKIE to the owner's Supabase session cookie");
const url = new URL(`/serie/${showId}`, base);

const anonymous = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(30_000) });
assert.equal(anonymous.status, 307, "Anonymous show requests must be redirected");
assert.match(anonymous.headers.get("location") ?? "", /\/login$/);
const anonymousApi = await fetch(new URL("/api/tmdb/trending", base),
  { redirect: "manual", signal: AbortSignal.timeout(30_000) });
assert.equal(anonymousApi.status, 401, "Anonymous API requests must be rejected");
console.log("Anonymous requests are redirected to /login or rejected with 401.");

async function request(options = {}, target = url) {
  const extra = options.headers?.Cookie;
  const response = await fetch(target, {
    ...options,
    headers: { ...options.headers, Cookie: [sessionCookie, extra].filter(Boolean).join("; ") },
    redirect: "manual", // Do not accidentally test a preview's Vercel login page.
    signal: AbortSignal.timeout(30_000),
  });
  // Next redirects an RSC request without the `_rsc` cache-busting hash to the
  // hashed URL. The client router sends it, so follow that once.
  const location = response.headers.get("location");
  if (options.headers?.RSC && response.status === 307 && target === url && location) {
    const hashed = new URL(location, target);
    assert.equal(hashed.pathname, url.pathname);
    assert.match(hashed.search, /^\?_rsc=/);
    await response.arrayBuffer();
    return request(options, hashed);
  }
  assert.equal(response.status, 200,
    `${target.pathname} must be accessible with the owner's session`);
  await response.arrayBuffer();
  return response;
}

// Show pages render on request: never ISR, never a shared cache (a TMDB
// failure streams as a 200 page that must not be reused).
for (const options of [
  {},
  { method: "HEAD" },
  { headers: { Cookie: "sb-test-auth-token=invalid-test-session" } },
  { headers: { RSC: "1", "Next-Router-Prefetch": "1" } },
  { headers: { "User-Agent": "bingbot/2.0" } },
]) {
  const response = await request(options);
  const cache = response.headers.get("x-vercel-cache") ??
    response.headers.get("x-nextjs-cache");
  const policy = response.headers.get("cache-control") ?? "";
  const variant = options.headers?.RSC ? "RSC" : options.headers?.["User-Agent"] ?? "HTML";
  console.log(`${options.method ?? "GET"} ${variant}: cache=${cache}; ${policy}`);
  assert.ok(cache === null || cache === "MISS",
    "Show pages must not be served from ISR or a shared cache");
  assert.match(policy, /private|no-store/, "Show pages must not be publicly cacheable");
  assert.equal(response.headers.get("set-cookie"), null,
    "Public show pages must never refresh or share a user's session");
  if (options.headers?.RSC) {
    assert.match(response.headers.get("content-type") ?? "", /text\/x-component/,
      "Client navigation must receive the RSC payload, not HTML");
  }
}

console.log("Public show HTML, HEAD, RSC, and crawler requests render without ISR.");

// next start exposes origin policies but has no Vercel CDN for route handlers.
// On Vercel, s-maxage is consumed by the CDN; require actual edge HITs instead.
for (const [route, lifetime] of [
  [`/api/tmdb/show/${showId}`, 86400],
  ["/api/tmdb/trending", 86400],
  ["/api/tmdb/search?q=breaking", 3600],
]) {
  const target = new URL(route, base);
  await request({}, target);
  // Vercel can cache API HEAD responses separately from GET responses.
  await request({ method: "HEAD" }, target);
  for (const options of [
    {},
    { method: "HEAD" },
    { headers: { Cookie: "sb-test-auth-token=invalid-test-session" } },
  ]) {
    const response = await request(options, target);
    const cache = response.headers.get("x-vercel-cache");
    const policy = response.headers.get("cache-control") ?? "";
    console.log(`${options.method ?? "GET"} ${route}: cache=${cache ?? "origin only"}; ${policy}`);
    assert.match(response.headers.get("content-type") ?? "", /application\/json/,
      "Public APIs must return JSON, not an HTML error or login page");
    assert.doesNotMatch(response.headers.get("set-cookie") ?? "", /auth-token/,
      "Cached JSON must never carry a user's session cookie");
    assert.match(policy, /(?:^|,\s*)public(?:,|$)/);
    assert.doesNotMatch(policy, /private|no-store/);
    assert.match(policy, /(?:^|,\s*)max-age=300(?:,|$)/,
      "Public JSON must retain its five-minute browser cache");
    if (cache !== null) {
      assert.equal(cache, "HIT", "Repeated public API requests must avoid function invocations");
    } else {
      assert.match(policy, new RegExp(`(?:^|,\\s*)s-maxage=${lifetime}(?:,|$)`),
        "The origin must declare the expected CDN lifetime");
    }
  }
}

console.log("Public JSON policies passed; CDN reuse verified where x-vercel-cache is available.");
