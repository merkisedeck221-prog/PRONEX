import { AdminActionForm } from "@/components/admin/action-form";
import { Field, inputClass } from "@/components/admin/table-tools";
import { Badge } from "@/components/ui/badge";
import { savePlanAction } from "@/lib/admin/actions/subscriptions";
import { AI_LEVEL_LABELS, CATEGORY_LABELS, isPlanCode, offerLabel, type AiLevel, type Category } from "@/lib/subscriptions/levels";

export type AdminPlanRow = {
  code: string;
  name: string;
  price_xof: number;
  duration_days: number;
  ai_level: string;
  categories: string[];
  monthly_quota: number | null;
  kind: string;
  unit_cost: number;
  daily_unlock_limit: number;
  is_active: boolean;
};

/**
 * Prix, crédits et coût par pronostic de chaque offre (savePlanAction :
 * requireAdmin, Zod, journalisé). Partagé par /admin/tarifs et /admin/abonnements.
 */
export function PlanPriceForms({ plans }: { plans: readonly AdminPlanRow[] }) {
  return (
    <>
    {plans.map((plan) =>
      isPlanCode(plan.code) ? (
        <AdminActionForm key={plan.code} action={savePlanAction} submitLabel="Enregistrer">
          <input type="hidden" name="code" value={plan.code} />
          <div className="flex flex-wrap items-end gap-3 rounded-md border p-3">
            <div className="min-w-40 space-y-1 text-sm">
              <p className="font-semibold">
                {offerLabel(plan.code)} {plan.is_active ? null : <Badge variant="outline">inactive</Badge>}
              </p>
              <p className="text-xs text-muted-foreground">
                Niveau {AI_LEVEL_LABELS[plan.ai_level as AiLevel] ?? plan.ai_level} · {plan.categories.map((c) => CATEGORY_LABELS[c as Category] ?? c).join(", ")} ·{" "}
                {plan.duration_days} jours
              </p>
            </div>
            <Field label="Nom">
              <input name="name" required minLength={2} maxLength={40} defaultValue={plan.name} className={`${inputClass} w-32`} />
            </Field>
            <Field label="Prix (XOF)">
              <input name="price_xof" type="number" required min={1} defaultValue={plan.price_xof} className={`${inputClass} w-28`} />
            </Field>
            {plan.kind === "pack" ? (
              <>
                <Field label="Crédits du pack">
                  <input name="monthly_quota" type="number" required min={1} defaultValue={plan.monthly_quota ?? ""} className={`${inputClass} w-28`} />
                </Field>
                <Field label="Crédits / pronostic">
                  <input name="unit_cost" type="number" required min={1} max={1000} defaultValue={plan.unit_cost} className={`${inputClass} w-24`} />
                </Field>
                <input type="hidden" name="daily_unlock_limit" value={plan.daily_unlock_limit} />
              </>
            ) : (
              <Field label="Limite / jour">
                <input name="daily_unlock_limit" type="number" required min={1} max={1000} defaultValue={plan.daily_unlock_limit} className={`${inputClass} w-24`} />
              </Field>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="is_active" defaultChecked={plan.is_active} className="size-4" />
              Active
            </label>
          </div>
        </AdminActionForm>
      ) : null,
    )}
    </>
  );
}
