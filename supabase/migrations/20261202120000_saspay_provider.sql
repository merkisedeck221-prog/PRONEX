-- ============================================================================
-- Fournisseur de paiement SasPay (décision du porteur, 01/12/2026)
-- Ajoute « saspay » partout où la liste des fournisseurs est contrôlée :
--   * payment_events.provider (journal anti-rejeu des notifications) ;
--   * start_topup, start_subscription, apply_payment (liste en dur) ;
--   * réglage payment_methods (activable / désactivable depuis l'administration).
-- Les fonctions sont mises à jour par remplacement de la seule liste, sans
-- toucher au reste de leur corps ; l'opération échoue si la liste est absente.
-- ============================================================================

alter table public.payment_events drop constraint if exists payment_events_provider_check;
alter table public.payment_events add constraint payment_events_provider_check
  check (provider in ('mock', 'fedapay', 'kkiapay', 'saspay'));

do $$
declare
  v_fn  regprocedure;
  v_def text;
  v_new text;
begin
  foreach v_fn in array array[
    'public.start_topup(bigint, text, text)'::regprocedure,
    'public.start_subscription(text, text)'::regprocedure,
    'public.apply_payment(text, text, text, text, integer, text)'::regprocedure
  ] loop
    v_def := pg_get_functiondef(v_fn);
    if position('''saspay''' in v_def) > 0 then
      continue; -- déjà à jour (migration rejouée)
    end if;
    v_new := replace(v_def, '(''mock'', ''fedapay'', ''kkiapay'')', '(''mock'', ''fedapay'', ''kkiapay'', ''saspay'')');
    if v_new = v_def then
      raise exception 'Liste des fournisseurs introuvable dans %', v_fn;
    end if;
    execute v_new;
  end loop;
end;
$$;

update public.app_settings
   set value = value || '{"saspay": {"enabled": true, "label": "Mobile Money et carte (SasPay)"}}'::jsonb
 where key = 'payment_methods' and not (value ? 'saspay');
