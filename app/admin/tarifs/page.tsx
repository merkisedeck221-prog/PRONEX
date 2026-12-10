import type { Metadata } from "next";
import { AdminActionForm } from "@/components/admin/action-form";
import { ComboSettingsForm } from "@/components/admin/combo-settings-form";
import { PlanPriceForms } from "@/components/admin/plan-price-forms";
import { AdminPage, Field, inputClass } from "@/components/admin/table-tools";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { deletePriceOverrideAction, saveFreeTopupSettingsAction, savePriceAction, setPricingModeAction } from "@/lib/admin/actions/pricing";
import { bundleWarning } from "@/lib/admin/settings";
import { requireAdmin } from "@/lib/auth/session";
import { quoteFreeTopup } from "@/lib/subscriptions/free-topup";
import { PLAN_LABELS } from "@/lib/subscriptions/levels";
import { getFreeTopupTerms } from "@/lib/subscriptions/queries";
import { createClient } from "@/lib/supabase/server";
import { formatXof } from "@/lib/utils/format";

export const metadata: Metadata = { title: "Tarifs · Administration" };

const MODES = [
  { value: "per_market", label: "Par pronostic uniquement" },
  { value: "per_match", label: "Par match complet uniquement" },
  { value: "both", label: "Les deux" },
] as const;

/**
 * Page Tarifs unique (décision du porteur, 10/12/2026) : recharge libre
 * (minimum, maximum, taux), prix et crédits des packs et de l'Illimité, coût
 * par pronostic, Combiné, puis l'ancien barème par marché. Chaque formulaire
 * appelle une Server Action admin (requireAdmin, Zod, journal d'audit).
 */
export default async function AdminPricingPage() {
  await requireAdmin();
  const supabase = await createClient();
  const [freeTerms, { data: plans }, { data: comboSettings }, { data: mode }, { data: markets }, { data: rules }, { data: competitions }] = await Promise.all([
    getFreeTopupTerms(),
    supabase
      .from("subscription_plans")
      .select("code, name, price_xof, duration_days, ai_level, categories, monthly_quota, kind, unit_cost, daily_unlock_limit, is_active, sort_order")
      .order("sort_order"),
    supabase.from("combo_settings").select("*").eq("id", true).maybeSingle(),
    supabase.from("app_settings").select("value").eq("key", "pricing_mode").maybeSingle(),
    supabase.from("markets").select("code, label, is_active").order("sort_order"),
    supabase.from("pricing_rules").select("id, scope, market_code, competition_id, credits, is_active").order("id"),
    supabase.from("competitions").select("id, name").order("name"),
  ]);
  const currentMode = typeof mode?.value === "string" ? mode.value : "both";
  const general = (rules ?? []).filter((r) => r.competition_id === null);
  const overrides = (rules ?? []).filter((r) => r.competition_id !== null);
  const marketRule = (code: string) => general.find((r) => r.scope === "market" && r.market_code === code);
  const bundleRule = general.find((r) => r.scope === "match_bundle");
  const competitionName = new Map((competitions ?? []).map((c) => [c.id, c.name]));
  const marketLabel = new Map((markets ?? []).map((m) => [m.code, m.label]));
  const activeMarketPrices = (markets ?? [])
    .filter((m) => m.is_active)
    .map((m) => marketRule(m.code))
    .filter((r): r is NonNullable<typeof r> => Boolean(r?.is_active))
    .map((r) => r.credits);
  const warning = bundleWarning(bundleRule?.is_active ? bundleRule.credits : null, activeMarketPrices);

  return (
    <AdminPage
      title="Tarifs"
      description="Tous les prix au même endroit. Ils sont relus par la base à chaque achat ou déblocage ; un achat déjà payé garde ses conditions. Chaque modification est journalisée."
    >
      <Card>
        <CardHeader>
          <CardTitle>Recharge libre</CardTitle>
          <CardDescription>
            L&apos;utilisateur choisit son montant (entre le minimum et le maximum) et reçoit montant ÷ taux crédits, arrondi à
            l&apos;entier inférieur, valables 30 jours. Niveau selon le montant : Essentiel en dessous du prix du pack Standard,
            Intermédiaire dès ce prix, Avancé dès le prix du pack Premium.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {freeTerms ? (
            <>
              <AdminActionForm action={saveFreeTopupSettingsAction} submitLabel="Enregistrer la recharge libre">
                <div className="flex flex-wrap items-end gap-3">
                  <Field label="Minimum (F CFA)">
                    <input name="min_xof" type="number" required min={100} step={1} defaultValue={freeTerms.min_xof} className={`${inputClass} w-32`} />
                  </Field>
                  <Field label="Maximum (F CFA)">
                    <input name="max_xof" type="number" required min={100} step={1} defaultValue={freeTerms.max_xof} className={`${inputClass} w-32`} />
                  </Field>
                  <Field label="F CFA pour 1 crédit">
                    <input name="xof_per_credit" type="number" required min={1} step={1} defaultValue={freeTerms.xof_per_credit} className={`${inputClass} w-28`} />
                  </Field>
                  <label className="flex items-center gap-2 pb-2 text-sm">
                    <input type="checkbox" name="enabled" defaultChecked={freeTerms.enabled} className="size-4" />
                    Recharge libre proposée
                  </label>
                </div>
              </AdminActionForm>
              <p className="text-xs text-muted-foreground">
                Exemples avec les réglages enregistrés :{" "}
                {[freeTerms.min_xof, freeTerms.standard_xof, freeTerms.premium_xof, 10_000]
                  .filter((v): v is number => typeof v === "number")
                  .map((amount) => {
                    const q = quoteFreeTopup(amount, { ...freeTerms, enabled: true });
                    return q.ok ? `${formatXof(amount)} → ${q.credits} crédits (niveau ${PLAN_LABELS[q.planCode]})` : `${formatXof(amount)} → refusé`;
                  })
                  .join(" · ")}
                .
              </p>
            </>
          ) : (
            <p className="text-sm text-destructive">Réglages de la recharge libre illisibles : la migration n&apos;est peut-être pas appliquée sur cette base.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Packs et abonnement Illimité</CardTitle>
          <CardDescription>
            Prix, crédits du pack et crédits utilisés par pronostic (aussi par ligne de coupon live). Illimité : aucun crédit, limite
            quotidienne. Statistiques et attribution manuelle : page Packs et abonnement.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <PlanPriceForms plans={plans ?? []} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Combiné</CardTitle>
          <CardDescription>Prix en crédits par match, supplément direct, régénération, remise et limites. Performances : page Suivi de l&apos;IA.</CardDescription>
        </CardHeader>
        <CardContent>
          {comboSettings ? <ComboSettingsForm settings={comboSettings} /> : <p className="text-sm text-muted-foreground">Réglages du Combiné indisponibles sur cette base.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Coupons live</CardTitle>
          <CardDescription>
            Pas de prix propre : chaque ligne de coupon live utilise les « crédits / pronostic » du pack débité (réglés ci-dessus),
            gratuite avec l&apos;Illimité.
          </CardDescription>
        </CardHeader>
      </Card>

      <h2 className="pt-4 text-lg font-semibold">Barème par marché (anciens crédits du portefeuille)</h2>
      <p className="text-sm text-muted-foreground">
        Prix en crédits par marché et par match complet, encore lus pour les crédits du portefeuille acquis avant les packs et pour
        certains remboursements. Ordre : règle de la compétition, puis règle générale.
      </p>
      <Card>
        <CardHeader>
          <CardTitle>Mode de tarification</CardTitle>
        </CardHeader>
        <CardContent>
          <AdminActionForm action={setPricingModeAction} submitLabel="Enregistrer" inline>
            <select name="mode" defaultValue={currentMode} className={inputClass} aria-label="Mode">
              {MODES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </AdminActionForm>
        </CardContent>
      </Card>

      {warning ? (
        <p role="alert" className="rounded-md border border-destructive p-3 text-sm text-destructive">
          {warning}
        </p>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Prix généraux</CardTitle>
          <CardDescription>Un marché sans prix actif n&apos;est pas achetable.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {(markets ?? []).map((m) => {
            const rule = marketRule(m.code);
            return (
              <AdminActionForm key={m.code} action={savePriceAction} hidden={{ scope: "market", market_code: m.code }} submitLabel="Enregistrer" variant="outline" inline>
                <span className="w-56 text-sm">
                  {m.label}
                  {!m.is_active ? <span className="text-xs text-muted-foreground"> (marché inactif)</span> : null}
                </span>
                <input name="credits" type="number" min={0} max={10000} required defaultValue={rule?.credits ?? ""} className={`${inputClass} w-24`} aria-label={`Prix ${m.label}`} />
                <select name="is_active" defaultValue={rule?.is_active === false ? "false" : "true"} className={inputClass} aria-label="Actif">
                  <option value="true">Actif</option>
                  <option value="false">Inactif</option>
                </select>
              </AdminActionForm>
            );
          })}
          <AdminActionForm action={savePriceAction} hidden={{ scope: "match_bundle" }} submitLabel="Enregistrer" variant="outline" inline>
            <span className="w-56 text-sm font-medium">Match complet</span>
            <input name="credits" type="number" min={0} max={10000} required defaultValue={bundleRule?.credits ?? ""} className={`${inputClass} w-24`} aria-label="Prix du match complet" />
            <select name="is_active" defaultValue={bundleRule?.is_active === false ? "false" : "true"} className={inputClass} aria-label="Actif">
              <option value="true">Actif</option>
              <option value="false">Inactif</option>
            </select>
          </AdminActionForm>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Surcharges par compétition</CardTitle>
          <CardDescription>Prioritaires sur les prix généraux pour les matchs de la compétition.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Compétition</TableHead>
                  <TableHead>Élément</TableHead>
                  <TableHead className="text-right">Prix</TableHead>
                  <TableHead>Actif</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {overrides.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-muted-foreground">
                      Aucune surcharge.
                    </TableCell>
                  </TableRow>
                ) : null}
                {overrides.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>{competitionName.get(r.competition_id!) ?? r.competition_id}</TableCell>
                    <TableCell>{r.scope === "match_bundle" ? "Match complet" : (marketLabel.get(r.market_code ?? "") ?? r.market_code)}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.credits}</TableCell>
                    <TableCell>{r.is_active ? "Oui" : "Non"}</TableCell>
                    <TableCell>
                      <AdminActionForm action={deletePriceOverrideAction} hidden={{ id: r.id }} submitLabel="Supprimer" variant="ghost" confirmMessage="Supprimer cette surcharge ?" inline />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <AdminActionForm action={savePriceAction} submitLabel="Ajouter ou modifier" inline>
            <Field label="Compétition">
              <select name="competition_id" required className={inputClass}>
                {(competitions ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Élément">
              <select name="target" className={inputClass} defaultValue="match_bundle" required>
                <option value="match_bundle">Match complet</option>
                {(markets ?? []).map((m) => (
                  <option key={m.code} value={`market:${m.code}`}>
                    {m.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Prix (crédits)">
              <input name="credits" type="number" min={0} max={10000} required className={`${inputClass} w-24`} />
            </Field>
          </AdminActionForm>
        </CardContent>
      </Card>
    </AdminPage>
  );
}
