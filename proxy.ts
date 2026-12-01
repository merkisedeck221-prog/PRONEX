import { NextResponse, type NextRequest } from "next/server";
import { canonicalRedirect } from "@/lib/seo/canonical-host";
import { buildContentSecurityPolicy, createNonce, NONCE_HEADER } from "@/lib/security/csp";
import { updateSession } from "@/lib/supabase/proxy";

/**
 * Proxy Next.js 16 (ancien « middleware ») : rafraîchit la session Supabase à
 * chaque requête de page. La protection des pages reste dans les mises en page.
 */
export async function proxy(request: NextRequest) {
  // Anciennes adresses Vercel → https://pronex.vercel.app (sauf /api, voir lib/seo/canonical-host.ts)
  const target = canonicalRedirect(request.headers.get("host"), request.nextUrl.pathname, request.nextUrl.search);
  if (target) return NextResponse.redirect(target, 308);

  // CSP à nonce (audit M3) : Next.js lit l'en-tête de la REQUÊTE pour signer ses
  // propres scripts ; le navigateur applique celui de la RÉPONSE.
  const nonce = createNonce();
  const csp = buildContentSecurityPolicy({
    nonce,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    dev: process.env.NODE_ENV !== "production",
    toolbar: Boolean(process.env.VERCEL_ENV) && process.env.VERCEL_ENV !== "production",
  });
  const response = await updateSession(request, { [NONCE_HEADER]: nonce, "Content-Security-Policy": csp });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    // Toutes les routes sauf les fichiers statiques, les images et les fichiers publics.
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml)$).*)",
  ],
};
