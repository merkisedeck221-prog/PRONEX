import type { Metadata } from "next";
import { AdminActionForm } from "@/components/admin/action-form";
import { AdminPage, Field, inputClass } from "@/components/admin/table-tools";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { savePaymentMethodsAction } from "@/lib/admin/actions/payments";
import { requireAdmin } from "@/lib/auth/session";
import { getPaymentProvider } from "@/lib/payments";
import { PAYMENT_PROVIDER_NAMES } from "@/lib/payments/types";
import { createClient } from "@/lib/supabase/server";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime, resolveTimezone } from "@/lib/utils/dates";
import { formatXof } from "@/lib/utils/format";

/** Notifications de paiement NON créditées automatiquement (audit financier 01/12/2026). */
const REVIEW_OUTCOMES = ["amount_mismatch", "currency_mismatch", "late_success_review", "unknown_topup"] as const;
const OUTCOME_LABELS: Record<string, string> = {
  amount_mismatch: "Montant payé différent du pack",
  currency_mismatch: "Devise inattendue",
  late_success_review: "Payé après un échec",
  unknown_topup: "Recharge inconnue",
};

export const metadata: Metadata = { title: "Moyens de paiement · Administration" };

const DEFAULT_LABELS: Record<string, string> = {
  mock: "Paiement de test",
  fedapay: "Mobile Money (FedaPay)",
  kkiapay: "Mobile Money (KkiaPay)",
};

function configuredProvider(): string | null {
  try {
    return getPaymentProvider().name;
  } catch {
    return null;
  }
}

export default async function AdminPaiementsPage() {
  const admin = await requireAdmin();
  const supabase = await createClient();
  const [{ data }, { data: toReview }] = await Promise.all([
    supabase.from("app_settings").select("value").eq("key", "payment_methods").maybeSingle(),
    supabase
      .from("payment_events")
      .select("id, provider, provider_ref, topup_id, reported_status, amount_xof, currency, outcome, detail, created_at")
      .in("outcome", [...REVIEW_OUTCOMES])
      .order("created_at", { ascending: false })
      .limit(50),
  ]);
  const timezone = resolveTimezone(admin.profile.timezone);
  const settings = (data?.value ?? {}) as Record<string, { enabled?: boolean; label?: string } | undefined>;
  const active = configuredProvider();

  return (
    <AdminPage
      title="Moyens de paiement"
      description="Activez ou désactivez un moyen de paiement et choisissez son libellé. Un moyen désactivé est refusé par la base, même si on contourne l'interface."
    >
      <Card>
        <CardHeader>
          <CardTitle>Fournisseur technique</CardTitle>
          <CardDescription>
            Choisi par la variable Vercel <code>PAYMENT_PROVIDER</code> ; ses clés secrètes restent dans Vercel, jamais ici.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm">
          {active ? (
            <p>
              Fournisseur utilisé pour les nouvelles recharges : <Badge>{active}</Badge>
            </p>
          ) : (
            <p className="text-destructive">Aucun fournisseur valide n&apos;est configuré : les recharges sont impossibles.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Paiements à vérifier</CardTitle>
          <CardDescription>
            Notifications reçues d&apos;un fournisseur mais <strong>non créditées</strong> automatiquement : montant ou devise
            différents du pack, paiement confirmé après un échec, ou recharge introuvable. Vérifiez chez le fournisseur avant
            tout ajustement manuel du solde.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {toReview && toReview.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Reçue le</TableHead>
                  <TableHead>Motif</TableHead>
                  <TableHead>Fournisseur</TableHead>
                  <TableHead>Référence</TableHead>
                  <TableHead>Montant annoncé</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {toReview.map((event) => (
                  <TableRow key={event.id}>
                    <TableCell>{formatDateTime(event.created_at, timezone)}</TableCell>
                    <TableCell>
                      <Badge variant="outline">{OUTCOME_LABELS[event.outcome] ?? event.outcome}</Badge>
                    </TableCell>
                    <TableCell>{event.provider}</TableCell>
                    <TableCell className="max-w-56 truncate font-mono text-xs">{event.provider_ref ?? "—"}</TableCell>
                    <TableCell className="tabular-nums">
                      {event.amount_xof === null
                        ? "—"
                        : event.currency && event.currency !== "XOF"
                          ? `${event.amount_xof.toLocaleString("fr-FR")} ${event.currency}`
                          : formatXof(event.amount_xof)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="text-sm text-muted-foreground">Aucun paiement en attente de vérification.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Activation et libellés</CardTitle>
        </CardHeader>
        <CardContent>
          <AdminActionForm action={savePaymentMethodsAction} submitLabel="Enregistrer">
            <div className="space-y-3">
              {PAYMENT_PROVIDER_NAMES.map((name) => {
                const s = settings[name];
                return (
                  <div key={name} className="flex flex-wrap items-end gap-3 rounded-md border p-3">
                    <label className="flex items-center gap-2 text-sm font-medium">
                      <input type="checkbox" name={`enabled_${name}`} defaultChecked={s?.enabled !== false} className="size-4" />
                      {name}
                      {name === active ? <Badge variant="outline">utilisé</Badge> : null}
                    </label>
                    <Field label="Libellé affiché">
                      <input
                        name={`label_${name}`}
                        required
                        minLength={2}
                        maxLength={60}
                        defaultValue={s?.label ?? DEFAULT_LABELS[name]}
                        className={`${inputClass} w-64`}
                      />
                    </Field>
                  </div>
                );
              })}
            </div>
          </AdminActionForm>
        </CardContent>
      </Card>
    </AdminPage>
  );
}
