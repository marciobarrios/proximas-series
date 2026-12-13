"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export function LoginMessage({ forbidden = false }: { forbidden?: boolean }) {
  return (
    <p className="mt-2 mb-6 max-w-sm text-sm text-muted-foreground">
      {forbidden
        ? "Esta cuenta no tiene acceso. Inicia sesión con una cuenta autorizada."
        : "Inicia sesión para continuar."}
    </p>
  );
}

// Reads `?error=` in the browser so the page stays static, and sends a signed-in
// visitor home. The proxy still decides access there: a session for an account
// outside ALLOWED_EMAILS is cleared and sent back with `?error=forbidden`.
export function LoginStatus() {
  const router = useRouter();
  const forbidden = useSearchParams().get("error") === "forbidden";

  useEffect(() => {
    if (forbidden) return;
    let cancelled = false;
    createClient().auth.getSession().then(({ data }) => {
      if (!cancelled && data.session) router.replace("/");
    });
    return () => {
      cancelled = true;
    };
  }, [forbidden, router]);

  return <LoginMessage forbidden={forbidden} />;
}
