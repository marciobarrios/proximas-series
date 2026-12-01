import type { Metadata } from "next";
import { LoginButton } from "@/components/auth/login-button";

export const metadata: Metadata = {
  title: "Iniciar sesión",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <main className="flex flex-1 flex-col items-center justify-center px-4 py-24 text-center">
      <p className="text-4xl" aria-hidden="true">📺🍿✨</p>
      <h1 className="mt-4 text-xl font-semibold">Próximas series es privada</h1>
      <p className="mt-2 mb-6 max-w-sm text-sm text-muted-foreground">
        {error === "forbidden"
          ? "Esta cuenta no tiene acceso. Inicia sesión con una cuenta autorizada."
          : "Inicia sesión para continuar."}
      </p>
      <LoginButton />
    </main>
  );
}
