# Próximas series

A personal TV show tracker to browse trending shows, search the TMDB catalog, and manage a watchlist by viewing status.

## Tech Stack

- **Framework** — Next.js 16 with React 19 and TypeScript
- **Database & Auth** — Supabase (PostgreSQL + OAuth)
- **TV Data** — TMDB API
- **Styling** — Tailwind CSS 4 + Shadcn/ui
- **Data Fetching** — SWR for client-side caching, Server Actions for mutations
- **Package Manager** — pnpm

## Features

- Browse weekly trending TV shows
- Search shows with a command palette (⌘K)
- View show details — genres, cast, networks, seasons, ratings
- Add/remove shows from your personal watchlist
- Mark shows as pending, watching, waiting for the next season, or seen with optimistic UI updates
- Filter your watchlist by status
- OAuth authentication via Supabase

## Getting Started

### Prerequisites

- Node.js 20+
- pnpm
- [Bun](https://bun.com) 1.5+ (only for `pnpm lint`)
- A [Supabase](https://supabase.com) project
- A [TMDB API key](https://developer.themoviedb.org)

### Environment Variables

Create a `.env.local` file with:

```
TMDB_API_KEY=<your-tmdb-api-key>
NEXT_PUBLIC_SUPABASE_URL=<your-supabase-project-url>
NEXT_PUBLIC_SUPABASE_ANON_KEY=<your-supabase-anon-key>
ALLOWED_EMAILS=<comma-separated Google account emails allowed to use the app>
```

The app is private. `src/proxy.ts` redirects every page to `/login` and answers
API requests with 401 unless the Supabase session belongs to an email in
`ALLOWED_EMAILS`. If the variable is unset, nobody gets in. A session for another
account is cleared and sent to `/login?error=forbidden`. Server code
(`getAuthClaims`, watchlist actions) applies the same check.
`/login` is a static page that the proxy skips, so a request redirected there
runs no function. It reads `?error=` and sends a signed-in visitor home in the
browser.

### Database Setup

Create the following tables in your Supabase project:

**`watchlist`** — `id`, `user_id`, `tmdb_id`, `title`, `poster_path`, `overview`, `first_air_date`, `vote_average`, `number_of_seasons`, `status` (`pending`, `watching`, `waiting`, or `seen`), `added_at`, `seen_at`

**`profiles`** — `id`, `display_name`, `avatar_url`

### Install & Run

```bash
pnpm install
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

## Public-page caching

Show pages (`/serie/[id]`) render on every request, with no ISR and no shared
cache. Scrapers request thousands of distinct show IDs once each, and ISR wrote a
page and a data entry for every one of them (see the
[December audit](docs/vercel-usage-2026-12-01.md)). Show and season details are
deduplicated per request only. They are not cached in the CDN either: the root
`loading.tsx` streams a 200 shell, so a TMDB failure would be cached as a 200
error page. Trending and watchlist release lookups are small, bounded sets and
keep a 24-hour persisted cache of only the fields the app uses. Episode status badges update their date in the
browser without a server request. Personal watchlist status loads with a
user-specific SWR key and Supabase's existing row-level security. Mutations
still authenticate on the server, refresh the browser's watchlist query, and
invalidate `/mis-series`.

The proxy runs on every route except build assets, `/_vercel`, `favicon.ico` and
`robots.txt`. Anonymous traffic is stopped there, before any page, API or TMDB
work runs.

To verify caching, run a production server (`pnpm build` then `pnpm start`) and:

```bash
SESSION_COOKIE='sb-<ref>-auth-token=base64-…' pnpm test:cache
# Against a deployment, or to select another existing TMDB show:
SESSION_COOKIE='…' BASE_URL=https://proximas-series.vercel.app SHOW_ID=37636 pnpm test:cache
```

Copy `SESSION_COOKIE` from your signed-in browser. The check first confirms that
anonymous show and API requests are redirected or rejected.

The check requests a show URL as GET, HEAD, with an invalid test-session
cookie, as an RSC prefetch, and as a crawler. It requires that none are served
from ISR or a shared cache, that none set cookies, and that RSC requests
receive an RSC payload.

It also warms the show, trending, and search JSON endpoints and checks GET,
HEAD, and synthetic-session requests for JSON content, no cookies, and a
five-minute browser cache. On Vercel it requires CDN HITs; against `next start`
it checks the origin's daily/hourly `s-maxage` instead, because the local server
has no CDN. Vercel consumes `s-maxage`, so a production HIT alone does not prove
the configured lifetime; confirm that separately in Vercel request details.

For a credential-free regression check, run `pnpm test:resources`. It builds
with Webpack, starts a local production server on port 3107 (`TEST_PORT` can
override it), replaces only TMDB, Supabase Auth and Google Fonts with fixtures, and
exercises the real Next.js caches. It verifies owner-only access (anonymous,
invalid and other-account sessions never reach TMDB), and that visiting show pages writes no ISR
pages and no per-show data entries, compact persisted payloads, invalid IDs,
and that provider failures render an error instead of a 404. **It recreates and removes `.next`**, so stop any local
dev/production server before running it. Fixture builds are removed afterward
to avoid accidentally deploying them. `pnpm build` still uses real providers.

Successful public JSON responses use the CDN: show/trending responses have a
24-hour CDN lifetime, searches one hour, and all three have a five-minute browser
lifetime. Search queries do not create persistent Next.js data-cache entries.
Errors and personalized pages are not given public cache headers. Show API
responses expose the app's compact view (eight cast members and ten items per
recommendation list), rather than the entire provider payload.

The daily interval for API, trending and release data is configured in
`src/lib/cache-policy.ts`. Do not reintroduce ISR or `unstable_cache` keyed by
show ID: the set of IDs is unbounded and crawlers walk it.

### Avoiding speculative work and crawler load

Internal links use `prefetch={false}`: opening a page or scrolling through its
show cards must not fetch other routes. Next.js still navigates on click, using
the existing loading states. This trades advance loading
for lower function usage, especially for JavaScript-enabled crawlers that would
otherwise prefetch every visible recommendation and the personal watchlist.

`/robots.txt` disallows the whole site for every crawler. It is advisory: the
scraper observed in December uses ordinary browser user agents from residential
IPs and ignores it.

To verify the resource reduction in a production browser build, open a show
with recommendations, let it hydrate, and scroll through the cards. The Network
panel must show no requests with `Next-Router-Prefetch: 1`. Clicking a show card
must still load that show's details. Do not use `next dev` for this check:
automatic prefetching is only enabled in production.

After deploying, compare `/serie/[id]` function invocations and active CPU in
Vercel Observability over equivalent traffic windows. Every show request uses
compute; existing usage totals are not reset by a deploy.
See [the resource audit](docs/vercel-resource-usage.md) for the production evidence,
remaining costs, and the checks to perform after deployment.

## Project Structure

```
src/
├── app/
│   ├── page.tsx              # Home — trending shows
│   ├── mis-series/           # Watchlist page with filters
│   ├── serie/[id]/           # Show detail page
│   ├── actions/              # Server actions (watchlist mutations)
│   └── api/tmdb/             # TMDB proxy routes (search, trending, show details)
├── components/
│   ├── auth/                 # Login button, user menu
│   ├── layout/               # Header, search bar
│   ├── shows/                # Show card, grid, skeleton
│   ├── watchlist/            # Watchlist card, grid, empty state
│   └── ui/                   # Shadcn/ui primitives
├── hooks/                    # useSession, useSearch
└── lib/                      # Auth helpers, TMDB client, Supabase clients, types
```
