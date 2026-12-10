-- Recharge libre (10/12/2026, décision du porteur) : l'utilisateur saisit un
-- montant ≥ minimum fixé par l'admin ; les crédits sont calculés EN BASE
-- (floor(montant / taux)) ; le niveau du lot dépend du montant :
--   < prix du pack STANDARD           → niveau du pack STARTER (Essentiel)
--   ≥ STANDARD et < prix du PREMIUM   → niveau du pack STANDARD (Intermédiaire)
--   ≥ prix du pack PREMIUM            → niveau du pack PREMIUM (Avancé)
-- La recharge est une commande « subscription » (lot de crédits) dont
-- `credits` > 0 : apply_topup crée le lot avec CE nombre de crédits au lieu
-- des crédits du pack. Montant et crédits figés (private.protect_topup).
-- Réglages (app_settings, modifiables dans /admin/tarifs, journalisés) :
--   topup_free_enabled, topup_min_xof, topup_max_xof, topup_xof_per_credit.

insert into public.app_settings (key, value, description, is_public) values
  ('topup_free_enabled', 'true'::jsonb, 'Recharge à montant libre proposée sur /recharger.', true),
  ('topup_min_xof', '1000'::jsonb, 'Montant minimum d''une recharge libre (F CFA).', true),
  ('topup_max_xof', '500000'::jsonb, 'Montant maximum d''une recharge libre (F CFA).', true),
  ('topup_xof_per_credit', '120'::jsonb, 'Recharge libre : nombre de F CFA pour 1 crédit (arrondi à l''entier inférieur).', true)
on conflict (key) do nothing;

-- Une commande de lot peut désormais porter un nombre de crédits (recharge libre).
alter table public.topups drop constraint topups_kind_check;
alter table public.topups add constraint topups_kind_check check (
  (kind = 'credits' and plan_code is null)
  or (kind = 'subscription' and plan_code is not null and credits >= 0)
);

-- Lot avec un nombre de crédits imposé (recharge libre). L'ancienne signature
-- (6 paramètres) reste l'entrée des packs et des attributions admin.
create or replace function private.create_subscription(
  p_user uuid, p_plan_code text, p_price integer, p_topup_id uuid, p_granted_by uuid, p_reason text, p_quota integer
) returns public.subscriptions
language plpgsql security definer set search_path = ''
as $$
declare
  v_plan  record;
  v_start timestamptz := now();
  v_row   public.subscriptions;
begin
  select sp.* into v_plan from public.subscription_plans sp where sp.code = p_plan_code;
  if not found then
    raise exception 'Formule % inconnue', p_plan_code using errcode = 'P0001';
  end if;
  if p_quota is not null and (v_plan.kind <> 'pack' or p_quota <= 0) then
    raise exception 'Crédits imposés réservés à un lot de type pack (> 0)' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('subscription:' || p_user::text, 0));
  if v_plan.kind = 'subscription' then
    select greatest(now(), coalesce(max(s.ends_at), now())) into v_start
      from public.subscriptions s where s.user_id = p_user and s.kind = 'subscription' and s.ends_at > now();
  end if;
  insert into public.subscriptions (user_id, plan_code, kind, ai_level, categories, quota_total, unit_cost, daily_unlock_limit,
                                    combo_daily_legs, combo_daily_regens, price_xof,
                                    starts_at, ends_at, topup_id, granted_by, grant_reason)
  values (p_user, v_plan.code, v_plan.kind, v_plan.ai_level, v_plan.categories, coalesce(p_quota, v_plan.monthly_quota), v_plan.unit_cost,
          v_plan.daily_unlock_limit, v_plan.combo_daily_legs, v_plan.combo_daily_regens, p_price,
          v_start, v_start + make_interval(days => v_plan.duration_days),
          p_topup_id, p_granted_by, p_reason)
  returning * into v_row;
  return v_row;
end;
$$;
revoke all on function private.create_subscription(uuid, text, integer, uuid, uuid, text, integer) from public, anon, authenticated;

create or replace function private.create_subscription(
  p_user uuid, p_plan_code text, p_price integer, p_topup_id uuid, p_granted_by uuid, p_reason text
) returns public.subscriptions
language sql security definer set search_path = ''
as $$
  select private.create_subscription(p_user, p_plan_code, p_price, p_topup_id, p_granted_by, p_reason, null::integer);
$$;
revoke all on function private.create_subscription(uuid, text, integer, uuid, uuid, text) from public, anon, authenticated;

-- Conditions de la recharge libre, lues en base (affichage ET contrôle).
create or replace function private.free_topup_terms()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'enabled', coalesce((private.setting('topup_free_enabled', 'false') #>> '{}')::boolean, false),
    'min_xof', greatest(100, coalesce((private.setting('topup_min_xof', '1000') #>> '{}')::integer, 1000)),
    'max_xof', greatest(100, coalesce((private.setting('topup_max_xof', '500000') #>> '{}')::integer, 500000)),
    'xof_per_credit', greatest(1, coalesce((private.setting('topup_xof_per_credit', '120') #>> '{}')::integer, 120)),
    'standard_xof', (select sp.price_xof from public.subscription_plans sp where sp.code = 'STANDARD'),
    'premium_xof', (select sp.price_xof from public.subscription_plans sp where sp.code = 'PREMIUM')
  );
$$;
revoke all on function private.free_topup_terms() from public, anon, authenticated;

-- Niveau (pack de référence) d'un montant.
create or replace function private.free_topup_plan(p_amount integer, p_terms jsonb)
returns text
language sql immutable set search_path = ''
as $$
  select case
    when p_amount >= coalesce((p_terms ->> 'premium_xof')::integer, 2147483647) then 'PREMIUM'
    when p_amount >= coalesce((p_terms ->> 'standard_xof')::integer, 2147483647) then 'STANDARD'
    else 'STARTER'
  end;
$$;
revoke all on function private.free_topup_plan(integer, jsonb) from public, anon, authenticated;

-- Conditions publiques (affichage de /recharger et de l'admin).
create or replace function public.get_free_topup_terms()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select private.free_topup_terms();
$$;
revoke all on function public.get_free_topup_terms() from public;
grant execute on function public.get_free_topup_terms() to anon, authenticated;

-- Commande d'une recharge libre : UNIQUEMENT le montant et le fournisseur.
-- Crédits, niveau et validité sont calculés ici, jamais reçus du navigateur.
create or replace function public.start_free_topup(p_amount_xof integer, p_provider text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_terms   jsonb := private.free_topup_terms();
  v_plan    record;
  v_code    text;
  v_credits integer;
  v_pending integer;
  v_methods jsonb;
  v_id      uuid;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'message', 'Connectez-vous pour recharger.');
  end if;
  if exists (select 1 from public.profiles p where p.id = v_user and p.is_banned) then
    return jsonb_build_object('ok', false, 'code', 'BANNED', 'message', 'Ce compte est suspendu.');
  end if;
  if (private.setting('maintenance_mode', 'false') #>> '{}')::boolean then
    return jsonb_build_object('ok', false, 'code', 'MAINTENANCE', 'message', 'Les recharges sont momentanément suspendues (maintenance).');
  end if;
  if not (v_terms ->> 'enabled')::boolean then
    return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'La recharge à montant libre est désactivée.');
  end if;
  if p_provider is null or p_provider not in ('mock', 'saspay') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Fournisseur de paiement inconnu.');
  end if;
  v_methods := private.setting('payment_methods', '{}');
  if jsonb_typeof(v_methods -> p_provider) = 'object' and (v_methods -> p_provider ->> 'enabled') = 'false' then
    return jsonb_build_object('ok', false, 'code', 'PAYMENT_DISABLED', 'message', 'Ce moyen de paiement est désactivé.');
  end if;
  if p_amount_xof is null or p_amount_xof < (v_terms ->> 'min_xof')::integer then
    return jsonb_build_object('ok', false, 'code', 'AMOUNT_TOO_LOW', 'message', 'Montant inférieur au minimum.',
                              'min_xof', (v_terms ->> 'min_xof')::integer);
  end if;
  if p_amount_xof > (v_terms ->> 'max_xof')::integer then
    return jsonb_build_object('ok', false, 'code', 'AMOUNT_TOO_HIGH', 'message', 'Montant supérieur au maximum.',
                              'max_xof', (v_terms ->> 'max_xof')::integer);
  end if;
  v_credits := p_amount_xof / (v_terms ->> 'xof_per_credit')::integer;
  if v_credits < 1 then
    return jsonb_build_object('ok', false, 'code', 'AMOUNT_TOO_LOW', 'message', 'Montant trop faible pour 1 crédit.',
                              'min_xof', (v_terms ->> 'min_xof')::integer);
  end if;
  v_code := private.free_topup_plan(p_amount_xof, v_terms);
  select sp.* into v_plan from public.subscription_plans sp where sp.code = v_code and sp.kind = 'pack';
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Niveau indisponible.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('start_topup:' || v_user::text, 0));
  select count(*) into v_pending from public.topups t
   where t.user_id = v_user and t.status = 'pending' and t.created_at > now() - interval '1 hour';
  if v_pending >= 10 then
    return jsonb_build_object('ok', false, 'code', 'TOO_MANY_PENDING', 'message', 'Trop de paiements en attente. Réessayez plus tard.');
  end if;
  insert into public.topups (user_id, pack_id, credits, bonus_credits, amount_xof, provider, status, promo_code_id, promo_bonus_credits, kind, plan_code)
  values (v_user, null, v_credits, 0, p_amount_xof, p_provider, 'pending', null, 0, 'subscription', v_plan.code)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'topup_id', v_id, 'plan_code', v_plan.code, 'plan_name', v_plan.name,
                            'amount_xof', p_amount_xof, 'credits', v_credits, 'duration_days', v_plan.duration_days);
end;
$$;
revoke all on function public.start_free_topup(integer, text) from public, anon;
grant execute on function public.start_free_topup(integer, text) to authenticated;

-- Activation : une commande de lot avec crédits (> 0) crée un lot de CE nombre de crédits.
create or replace function public.apply_topup(p_topup_id uuid, p_status public.topup_status)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_topup   record;
  v_pack    text;
  v_balance integer;
  v_new     integer;
  v_tx_id   bigint;
  v_sub     public.subscriptions;
begin
  if p_status is null or p_status = 'pending' then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Statut final attendu : succeeded, failed ou cancelled.');
  end if;
  select t.* into v_topup from public.topups t where t.id = p_topup_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'Recharge introuvable.');
  end if;
  if v_topup.status <> 'pending' then
    return jsonb_build_object('ok', true, 'already_processed', true, 'status', v_topup.status, 'topup_id', v_topup.id);
  end if;
  if p_status = 'succeeded' and v_topup.kind = 'subscription' then
    v_sub := private.create_subscription(v_topup.user_id, v_topup.plan_code, v_topup.amount_xof, v_topup.id, null, null,
                                         nullif(v_topup.credits, 0));
    update public.topups set status = 'succeeded', completed_at = now() where id = v_topup.id;
    return jsonb_build_object('ok', true, 'already_processed', false, 'status', 'succeeded', 'topup_id', v_topup.id,
                              'credited', 0, 'subscription_id', v_sub.id, 'plan_code', v_sub.plan_code,
                              'quota_total', v_sub.quota_total,
                              'starts_at', v_sub.starts_at, 'ends_at', v_sub.ends_at);
  end if;
  if p_status = 'succeeded' then
    select w.balance into v_balance from public.wallets w where w.user_id = v_topup.user_id for update;
    if not found then
      return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'message', 'Portefeuille introuvable.');
    end if;
    v_new := v_balance + v_topup.credits;
    select cp.name into v_pack from public.credit_packs cp where cp.id = v_topup.pack_id;
    update public.wallets set balance = v_new where user_id = v_topup.user_id;
    insert into public.credit_transactions (user_id, type, amount, balance_after, reference_type, reference_id, description)
    values (v_topup.user_id, 'topup', v_topup.credits, v_new, 'topup', v_topup.id::text,
            'Recharge' || coalesce(' : pack ' || v_pack, '') || ' (' || v_topup.credits || ' crédits)')
    returning id into v_tx_id;
    update public.topups set status = 'succeeded', completed_at = now() where id = v_topup.id;
    return jsonb_build_object('ok', true, 'already_processed', false, 'status', 'succeeded', 'topup_id', v_topup.id,
                              'credited', v_topup.credits, 'new_balance', v_new, 'transaction_id', v_tx_id);
  end if;
  update public.topups set status = p_status, completed_at = now() where id = v_topup.id;
  return jsonb_build_object('ok', true, 'already_processed', false, 'status', p_status, 'topup_id', v_topup.id, 'credited', 0);
end;
$$;
