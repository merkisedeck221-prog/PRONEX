-- ============================================================================
-- Paiement : SasPay UNIQUEMENT, en mobile money (décision du porteur, 07/12/2026)
-- FedaPay et KkiaPay (jamais branchés) sont retirés des listes de fournisseurs
-- acceptés. « mock » reste le paiement SIMULÉ des tests (réservé aux
-- administrateurs en production, refusé dès que SasPay est configuré).
-- Prérequis : 20261202120000_saspay_provider.sql (ajout de « saspay »).
-- Les recharges historiques ne sont pas modifiées.
-- ============================================================================

alter table public.payment_events drop constraint if exists payment_events_provider_check;
alter table public.payment_events add constraint payment_events_provider_check
  check (provider in ('mock', 'saspay'));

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
    if position('(''mock'', ''saspay'')' in v_def) > 0 then
      continue; -- déjà à jour (migration rejouée)
    end if;
    v_new := replace(v_def, '(''mock'', ''fedapay'', ''kkiapay'', ''saspay'')', '(''mock'', ''saspay'')');
    if v_new = v_def then
      raise exception 'Liste des fournisseurs (avec saspay) introuvable dans % : appliquer d''abord 20261202120000_saspay_provider.sql', v_fn;
    end if;
    execute v_new;
  end loop;
end;
$$;

update public.app_settings
   set value = (value - 'fedapay' - 'kkiapay')
               || jsonb_build_object('saspay', jsonb_build_object('enabled', true, 'label', 'Mobile Money (SasPay)'))
 where key = 'payment_methods';
