// The app is private: only accounts listed in ALLOWED_EMAILS (comma-separated)
// may use it. An unset variable allows nobody, so a missing setting fails closed.
export function isAllowedEmail(email: unknown): boolean {
  if (typeof email !== "string" || email === "") return false;
  const allowed = (process.env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(email.toLowerCase());
}
