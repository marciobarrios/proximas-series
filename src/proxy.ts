import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isAllowedEmail } from "@/lib/allowed-email";

// Reachable without an allowed session: the sign-in page and the OAuth return.
const PUBLIC_PATHS = new Set(["/login", "/api/auth/callback"]);

export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Validate the JWT locally and refresh it only when it is close to expiring.
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  const { pathname } = request.nextUrl;

  // Carry refreshed or cleared session cookies onto a replacement response.
  const withSessionCookies = (response: NextResponse) => {
    supabaseResponse.cookies.getAll().forEach((cookie) =>
      response.cookies.set(cookie)
    );
    return response;
  };

  if (claims && isAllowedEmail(claims.email)) {
    if (pathname === "/login") {
      return withSessionCookies(NextResponse.redirect(new URL("/", request.url)));
    }
    return supabaseResponse;
  }

  // A valid session for another Google account: delete its (possibly chunked)
  // auth cookies so it can't linger.
  const deny = (response: NextResponse) => {
    if (claims) {
      request.cookies.getAll()
        .filter(({ name }) => /^sb-.+-auth-token(?:\.\d+)?$/.test(name))
        .forEach(({ name }) => response.cookies.delete(name));
    }
    return response;
  };

  if (PUBLIC_PATHS.has(pathname)) return deny(supabaseResponse);

  if (pathname.startsWith("/api/")) {
    return deny(NextResponse.json({ error: "Unauthorized" }, { status: 401 }));
  }

  const login = new URL("/login", request.url);
  if (claims) login.searchParams.set("error", "forbidden");
  return deny(NextResponse.redirect(login));
}

export const config = {
  // Everything except build assets, platform endpoints and robots.txt. Gating
  // here stops anonymous traffic before any page, API or TMDB work runs.
  matcher: ["/((?!_next/static|_next/image|_vercel|favicon.ico|robots.txt).*)"],
};
