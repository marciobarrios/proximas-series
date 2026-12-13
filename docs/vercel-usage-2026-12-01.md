# Vercel ISR review — 1 December 2026

## Finding

ISR writes still come from `/serie/[id]`. They are no longer driven by
identifiable crawlers. Production request logs for 18:26–19:26 UTC on 1 December
held 76 requests:

- 66 were `/serie/[id]`, each for a **different show ID**: 51 cold ISR `MISS`,
  15 `STALE` (background regeneration). There was no cache `HIT`.
- The requests came from about 30 countries (TR, BR, PK, IQ, ES, EC, UZ, …) and
  many edge regions, roughly one per minute, with ordinary Chrome/Firefox
  desktop user agents.
- The other requests were `facebookexternalhit` fetching `/` every few
  minutes, which does no ISR work, and one `robots.txt`.

This is a distributed scraper using residential IPs. It walks the show catalog,
which is unbounded because every page links to 20 more shows. It ignores the
site-wide `Disallow: /` deployed on 28 September. Neither Log-only firewall
rule matches it, because both match on user agent. Both rules were still set to
Log, unpublished as Deny. Under ISR, each new ID wrote an HTML page, an RSC
payload, and the detail/season data-cache entries. A STALE hit rewrote them.
None of that was ever read again. At about 60 show IDs an hour this matches the
roughly 30K write units a day recorded in September.

The Hobby plan could not supply daily ISR totals through the API, because
Observability Plus is required. Runtime logs keep one hour. The sample shows
the mechanism and is not a usage total.

## Change

- `/serie/[id]` renders dynamically (`force-dynamic`), so it creates no ISR entries.
- `getShowDetail` and `getSeasonDetail` use only React's per-request `cache`,
  so they write no persisted data-cache entries per ID.
- `/api/tmdb/show/[id]` keeps its 24-hour CDN `s-maxage`. CDN caching is not
  billed as ISR, and 5xx responses are not cached.
- Trending (a single entry) and watchlist release lookups (bounded by
  watchlists) keep their compact 24-hour `unstable_cache`.

A cold ISR MISS already invoked the function, so for this traffic the change
removes the writes without adding invocations. Repeat human views now render
instead of hitting a cache. That cost is negligible for a personal app.

Rejected: caching show HTML in the CDN through `Vercel-CDN-Cache-Control`. The
root `loading.tsx` streams a 200 shell, so a TMDB failure would be cached as a
200 error page for up to a day. Stale-while-revalidate could also replace a good
cached page with that error page.

## Validation

`pnpm lint`, `pnpm build` (`/serie/[id]` is now `ƒ`), and `pnpm test:resources`
pass. The resource test now asserts that no ISR page files are written, that
only one persisted data entry exists (trending), that responses are not
publicly cacheable, and that provider failures render an error rather than a 404.

## After deployment

1. Run `BASE_URL=https://proximas-series.vercel.app pnpm test:cache`.
2. In the project's usage page, ISR writes per complete day should fall from
   about 30K to near zero. Rolling 30-day totals fall only as old days expire.
3. Watch active CPU and function invocations against the
   [budgets](vercel-usage-2026-09-28.md#operating-budgets-and-acceptance-criteria).
   The scraper still costs one invocation per request. If CPU becomes the
   limit, a firewall **Challenge** rule on `/serie/` stops it before the
   function runs. Humans pass a one-time browser check. User-agent rules cannot
   match this traffic.

## Follow-up: owner-only access

The scrapers only used public show pages. The logs held no `/mis-series`,
server action or API requests. The app is now private to the owner's Google
account:

- `src/proxy.ts` runs on every route except build assets, `/_vercel`,
  `favicon.ico` and `robots.txt`. Without a session whose email is in
  `ALLOWED_EMAILS`, pages redirect to `/login` and APIs return 401.
- `ALLOWED_EMAILS` is set for Production and Preview in Vercel. It is kept out of
  the repository, which is public.
- A scraper request now costs one proxy invocation and a redirect. No page
  function runs, TMDB is not called, and nothing is written to ISR.
- This replaces the firewall Challenge option above. The two Log-only firewall
  rules can be removed.

## Follow-up: 12 December — scraper still costs invocations

Owner-only access stopped TMDB calls and ISR writes, but the scraper kept
going. Over the 30 days to 12 December, proximas-series made 68K of the
account's 90K function invocations, almost all on `/login`. Each scraper
request ran the proxy on `/serie/[id]`, then the proxy again on `/login`, then
the dynamic `/login` page.

- Firewall: a custom **Challenge** rule now covers every path except
  `/api/auth/callback` and `/robots.txt`. The two Log-only user-agent rules
  were removed. Anonymous requests to `/`, `/login` and `/serie/[id]` now get
  `429` with `x-vercel-mitigated: challenge` before any function runs.
- `/login` is static and excluded from the proxy matcher. It reads `?error=`
  and redirects a signed-in visitor in the browser. A request that gets past
  the firewall now costs one proxy invocation and a CDN hit.
