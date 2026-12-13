import { Suspense } from "react";
import type { Metadata } from "next";
import { LoginButton } from "@/components/auth/login-button";
import { LoginMessage, LoginStatus } from "@/components/auth/login-status";

export const metadata: Metadata = {
  title: "Iniciar sesión",
};

// Static: served from the CDN without running a function. The proxy skips this
// path, so a scraper redirected here costs nothing after the first redirect.
export default function LoginPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center px-4 py-24 text-center">
      <p className="text-4xl" aria-hidden="true">📺🍿✨</p>
      <h1 className="mt-4 text-xl font-semibold">Próximas series es privada</h1>
      <Suspense fallback={<LoginMessage />}>
        <LoginStatus />
      </Suspense>
      <LoginButton />
    </main>
  );
}
