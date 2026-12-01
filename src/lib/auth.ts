import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "./supabase/server";
import { isAllowedEmail } from "./allowed-email";

export const getAuthClaims = cache(async () => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();

  if (error) return null;

  // The proxy already gates requests; this keeps server code fail-closed too.
  const claims = data?.claims;
  return claims && isAllowedEmail(claims.email) ? claims : null;
});

export async function requireAuth() {
  const claims = await getAuthClaims();
  if (!claims) {
    redirect("/login");
  }
  return claims;
}
