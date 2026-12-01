import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AuthCard } from "@/components/auth/auth-card";
import { AdminMfaPanel } from "@/components/auth/admin-mfa";
import { safeNextPath } from "@/lib/auth/redirect";
import { getAdminMfaState, requireUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Sécurité de l'administration · PRONEX", robots: { index: false } };

/**
 * Double authentification OBLIGATOIRE des administrateurs (30/11/2026) :
 * activation (QR code d'une application d'authentification) puis code à
 * 6 chiffres à chaque nouvelle session. Réservée aux comptes administrateurs.
 */
export default async function AdminMfaPage({ searchParams }: PageProps<"/securite-admin">) {
  const user = await requireUser();
  if (user.profile.role !== "admin") notFound();

  const params = await searchParams;
  const raw = typeof params.next === "string" ? params.next : "/admin";
  const next = safeNextPath(raw.startsWith("/admin") ? raw : "/admin");
  const state = await getAdminMfaState();

  return (
    <AuthCard
      title={state === "enroll" ? "Activer la double authentification" : "Code de sécurité"}
      description={
        state === "enroll"
          ? "L'administration de PRONEX est protégée par un code à usage unique, en plus du mot de passe."
          : "Saisissez le code à 6 chiffres affiché par votre application d'authentification."
      }
    >
      <AdminMfaPanel mode={state} next={next} />
    </AuthCard>
  );
}
