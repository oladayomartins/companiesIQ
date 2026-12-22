/**
 * Where to send someone after they sign in: a page on this site, or /app.
 *
 * `next` comes from the address bar, so anyone can write a sign-in link with
 * their own value in it. Unchecked, it could send a person who has just signed
 * in to a copy of this site, or run a `javascript:` address on the page.
 */
export function safeNext(next: string | null | undefined): string {
  const fallback = "/app";
  if (!next || !next.startsWith("/")) return fallback;
  // Resolve it the way a browser does: "//evil.com", "/\evil.com" and
  // "/<tab>/evil.com" all start with a slash and all leave the site.
  const base = "https://site.invalid";
  try {
    const url = new URL(next, base);
    const path = url.pathname + url.search + url.hash;
    // "/.//evil.com" stays here once, then leaves when the result is resolved again.
    return url.origin === base && !path.startsWith("//") ? path : fallback;
  } catch {
    return fallback;
  }
}
