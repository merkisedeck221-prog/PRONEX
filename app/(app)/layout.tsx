import { getMySubscriptions } from "@/lib/subscriptions/queries";
import { PLAN_LABELS } from "@/lib/subscriptions/levels";
import { DesignScope } from "@/components/layout/design-scope";
import { AppHeader } from "@/components/layout/app-header";
import { BottomNav } from "@/components/layout/app-nav";
import { ComboCartBar } from "@/components/combos/combo-cart-bar";
import { getComboSettings } from "@/lib/combos/queries";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { signOutAction } from "@/lib/auth/actions";
import { requireUser } from "@/lib/auth/session";
import { countUnreadNotifications } from "@/lib/notifications/queries";
import { createClient } from "@/lib/supabase/server";

/**
 * Espace connecté. Vérifications CÔTÉ SERVEUR à chaque requête :
 *  - pas de session  → /connexion?next=<page demandée> ;
 *  - compte suspendu → message, aucune page de l'espace n'est affichée (RG-F1-2).
 */
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser({ allowBanned: true });

  if (user.profile.is_banned) {
    return (
      <main className="pxa mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-10">
        <Card>
          <CardHeader>
            <CardTitle>
              <h1 className="text-xl font-semibold">Compte suspendu</h1>
            </CardTitle>
            <CardDescription>
              Votre compte a été suspendu. Vous ne pouvez plus accéder à l&apos;espace membre ni débloquer de
              pronostic. Pour toute question, contactez le support.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form action={signOutAction}>
              <Button type="submit" variant="outline">
                Se déconnecter
              </Button>
            </form>
          </CardContent>
        </Card>
      </main>
    );
  }

  const supabase = await createClient();
  const [{ data: wallet }, unreadCount, mine, comboSettings] = await Promise.all([
    supabase.from("wallets").select("balance").eq("user_id", user.id).maybeSingle(),
    countUnreadNotifications(user.id),
    getMySubscriptions(user.id),
    getComboSettings(),
  ]);
  const current = mine.current;
  // Affichage du lien « Administration » seulement : l'accès réel est contrôlé
  // par requireAdmin() (double authentification) et par is_admin() en base.
  const isAdmin = user.profile.role === "admin" && !user.profile.is_banned;

  return (
    <div className="pxa flex min-h-full flex-1 flex-col">
      <DesignScope />
      <AppHeader
        displayName={user.profile.display_name}
        balance={wallet?.balance ?? null}
        plan={
          current
            ? { name: PLAN_LABELS[current.plan_code], remaining: null }
            : mine.packs.length > 0
              ? { name: "Packs", remaining: mine.packCredits }
              : null
        }
        isAdmin={isAdmin}
        unreadCount={unreadCount}
      />
      <div id="contenu" tabIndex={-1} className="flex flex-1 flex-col outline-none">
        {children}
      </div>
      {/* Espace réservé à la barre de navigation mobile (fixe en bas). */}
      <div aria-hidden className="pb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:pb-0" />
      {comboSettings?.is_enabled === false ? null : <ComboCartBar minLegs={comboSettings?.min_legs ?? 2} />}
      <BottomNav />
    </div>
  );
}
