import { AdminActionForm } from "@/components/admin/action-form";
import { Field, inputClass } from "@/components/admin/table-tools";
import { saveComboSettingsAction } from "@/lib/admin/actions/combos";
import type { Tables } from "@/types/database";

/**
 * Réglages du Combiné (prix en crédits, remise, limites, délais, cache).
 * saveComboSettingsAction : requireAdmin, Zod, journalisé. Partagé par
 * /admin/tarifs et /admin/ia.
 */
export function ComboSettingsForm({ settings }: { settings: Tables<"combo_settings"> }) {
  const discount = Array.isArray(settings.discounts) ? (settings.discounts[0] as { min_legs?: number; pct?: number } | undefined) : undefined;
  return (
    <AdminActionForm action={saveComboSettingsAction} submitLabel="Enregistrer les réglages">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {(
          [
            ["prematch_leg_cost", "Match avant-match (crédits)", settings.prematch_leg_cost],
            ["live_surcharge", "Supplément direct (crédits)", settings.live_surcharge],
            ["regen_leg_cost", "Régénération d'un match (crédits)", settings.regen_leg_cost],
            ["min_legs", "Matchs minimum", settings.min_legs],
            ["max_legs", "Matchs maximum", settings.max_legs],
            ["discount_min_legs", "Remise dès (matchs)", discount?.min_legs ?? 4],
            ["discount_pct", "Remise (%)", discount?.pct ?? 0],
            ["regen_cooldown_prematch_s", "Délai régénération avant-match (s)", settings.regen_cooldown_prematch_s],
            ["regen_cooldown_live_s", "Délai régénération direct (s)", settings.regen_cooldown_live_s],
            ["cache_ttl_prematch_s", "Cache avant-match (s)", settings.cache_ttl_prematch_s],
            ["cache_ttl_live_s", "Cache direct (s)", settings.cache_ttl_live_s],
            ["leg_timeout_prematch_ms", "Délai max avant-match (ms)", settings.leg_timeout_prematch_ms],
            ["leg_timeout_live_ms", "Délai max direct (ms)", settings.leg_timeout_live_ms],
          ] as const
        ).map(([name, label, value]) => (
          <Field key={name} label={label}>
            <input name={name} type="number" required defaultValue={value} className={`${inputClass} w-full`} />
          </Field>
        ))}
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm">
        <input type="checkbox" name="is_enabled" defaultChecked={settings.is_enabled} />
        Combiné activé
      </label>
    </AdminActionForm>
  );
}
