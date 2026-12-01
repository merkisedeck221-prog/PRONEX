-- ============================================================================
-- Audit de sécurité financière (01/12/2026)
--
-- Constats (tests réels sur la base de test pronostics-dev) :
--   FIN-1 Le plafond de 10 recharges en attente par heure se contournait par
--         requêtes simultanées (16 créées sur 25 envoyées en parallèle).
--   FIN-2 Le montant et la devise réellement payés n'étaient jamais comparés
--         au prix du pack ; aucune trace des notifications de paiement ; un
--         « payé » reçu après un « échec » était ignoré sans alerte.
--   FIN-3 complete_generation pouvait échouer (doublon de déblocage) si
--         l'utilisateur débloquait le même pronostic au même instant.
-- Défense en profondeur :
--   FIN-4 Une recharge, une réservation, une libération ou une annulation ne
--         peut produire qu'UNE écriture dans le grand livre (index uniques).
--   FIN-5 Les montants d'une recharge sont figés ; un statut final ne change plus.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- FIN-4 : unicité des écritures du grand livre par opération
-- ---------------------------------------------------------------------------
create unique index if not exists credit_transactions_one_topup_credit
  on public.credit_transactions (reference_id) where reference_type = 'topup';
create unique index if not exists credit_transactions_one_generation_hold
  on public.credit_transactions (reference_id) where reference_type = 'generation_hold';
create unique index if not exists credit_transactions_one_generation_release
  on public.credit_transactions (reference_id) where reference_type = 'generation_release';
create unique index if not exists credit_transactions_one_reversal
  on public.credit_transactions (reference_id) where reference_type = 'reversal';

-- ---------------------------------------------------------------------------
-- FIN-5 : intégrité des recharges
-- ---------------------------------------------------------------------------
create or replace function private.protect_topup()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if new.user_id is distinct from old.user_id
     or new.pack_id is distinct from old.pack_id
     or new.credits is distinct from old.credits
     or new.bonus_credits is distinct from old.bonus_credits
     or new.promo_bonus_credits is distinct from old.promo_bonus_credits
     or new.promo_code_id is distinct from old.promo_code_id
     or new.amount_xof is distinct from old.amount_xof
     or new.provider is distinct from old.provider
     or new.created_at is distinct from old.created_at then
    raise exception 'Recharge % : montant, crédits, fournisseur et titulaire ne sont pas modifiables', old.id
      using errcode = 'P0001';
  end if;
  if old.provider_ref is not null and new.provider_ref is distinct from old.provider_ref then
    raise exception 'Recharge % : la référence du fournisseur est déjà fixée', old.id using errcode = 'P0001';
  end if;
  if old.status <> 'pending' and new.status is distinct from old.status then
    raise exception 'Recharge % : statut final (%) non modifiable', old.id, old.status using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists topups_protect on public.topups;
create trigger topups_protect before update on public.topups
  for each row execute function private.protect_topup();

-- ---------------------------------------------------------------------------
-- FIN-1 : plafond de recharges en attente, sans course possible
-- (même fonction, avec un verrou par utilisateur avant le comptage)
-- ---------------------------------------------------------------------------
create or replace function public.start_topup(p_pack_id bigint, p_provider text, p_promo_code text default null::text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user      uuid := (select auth.uid());
  v_pack      record;
  v_pending   integer;
  v_methods   jsonb;
  v_id        uuid;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'message', 'Connectez-vous pour recharger votre compte.');
  end if;
  if exists (select 1 from public.profiles p where p.id = v_user and p.is_banned) then
    return jsonb_build_object('ok', false, 'code', 'BANNED', 'message', 'Ce compte est suspendu.');
  end if;
  if (private.setting('maintenance_mode', 'false') #>> '{}')::boolean then
    return jsonb_build_object('ok', false, 'code', 'MAINTENANCE', 'message', 'Les recharges sont momentanément suspendues (maintenance).');
  end if;
  if nullif(btrim(coalesce(p_promo_code, '')), '') is not null then
    return jsonb_build_object('ok', false, 'code', 'PROMO_DISABLED', 'message', 'Les codes promo ne sont plus proposés.');
  end if;
  if p_provider is null or p_provider not in ('mock', 'fedapay', 'kkiapay') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Fournisseur de paiement inconnu.');
  end if;
  v_methods := private.setting('payment_methods', '{}');
  if jsonb_typeof(v_methods -> p_provider) = 'object' and (v_methods -> p_provider ->> 'enabled') = 'false' then
    return jsonb_build_object('ok', false, 'code', 'PAYMENT_DISABLED', 'message', 'Ce moyen de paiement est désactivé.');
  end if;
  select cp.id, cp.name, cp.credits, cp.price_xof
    into v_pack
    from public.credit_packs cp
   where cp.id = p_pack_id and cp.is_active
     and (cp.available_from is null or cp.available_from <= now())
     and (cp.available_until is null or cp.available_until > now());
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_AVAILABLE', 'message', 'Ce pack n''est pas disponible.');
  end if;
  -- FIN-1 : les demandes simultanées d'un même utilisateur passent une par une.
  perform pg_advisory_xact_lock(hashtextextended('start_topup:' || v_user::text, 0));
  select count(*) into v_pending
    from public.topups t
   where t.user_id = v_user and t.status = 'pending' and t.created_at > now() - interval '1 hour';
  if v_pending >= 10 then
    return jsonb_build_object('ok', false, 'code', 'TOO_MANY_PENDING', 'message', 'Trop de recharges en attente. Réessayez plus tard.');
  end if;
  insert into public.topups (user_id, pack_id, credits, bonus_credits, amount_xof, provider, status, promo_code_id, promo_bonus_credits)
  values (v_user, v_pack.id, v_pack.credits, 0, v_pack.price_xof, p_provider, 'pending', null, 0)
  returning id into v_id;
  return jsonb_build_object(
    'ok', true,
    'topup_id', v_id,
    'pack_name', v_pack.name,
    'credits', v_pack.credits,
    'bonus_credits', 0,
    'promo_bonus_credits', 0,
    'amount_xof', v_pack.price_xof
  );
end;
$function$;

-- ---------------------------------------------------------------------------
-- FIN-3 : complete_generation verrouille le portefeuille avant de vérifier l'accès
-- (même ordre de verrous que unlock_prediction : plus de doublon possible)
-- ---------------------------------------------------------------------------
create or replace function public.complete_generation(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_req      record;
  v_fixture  record;
  v_balance  integer;
begin
  select * into v_req from public.generation_requests where id = p_request_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if v_req.status in ('succeeded', 'failed') then
    return jsonb_build_object('ok', true, 'already_processed', true, 'status', v_req.status);
  end if;
  select f.status_short, f.kickoff_at into v_fixture from public.fixtures f where f.id = v_req.fixture_id;
  if v_fixture.status_short in ('PST', 'CANC', 'ABD', 'AWD', 'WO') then
    return private.release_generation(v_req.id, 'Match reporté ou annulé pendant l''analyse');
  end if;
  if v_fixture.status_short not in ('NS', 'TBD') or v_fixture.kickoff_at <= now() then
    return private.release_generation(v_req.id, 'Le match a commencé pendant l''analyse');
  end if;
  if not exists (select 1 from public.predictions p join public.markets m on m.code = p.market_code and m.is_active
                  where p.fixture_id = v_req.fixture_id and p.status = 'published'
                    and (v_req.market_code is null or p.market_code = v_req.market_code)) then
    return private.release_generation(v_req.id, 'Aucun pronostic produit pour ce type d''analyse');
  end if;
  -- FIN-3 : verrou du portefeuille AVANT la vérification d'accès.
  select w.balance into v_balance from public.wallets w where w.user_id = v_req.user_id for update;
  if private.has_access(v_req.user_id, v_req.fixture_id, v_req.market_code) then
    if v_req.price > 0 and v_req.hold_transaction_id is not null then
      update public.wallets set balance = v_balance + v_req.price where user_id = v_req.user_id;
      insert into public.credit_transactions (user_id, type, amount, balance_after, reference_type, reference_id, description)
      values (v_req.user_id, 'refund', v_req.price, v_balance + v_req.price, 'generation_release', v_req.id::text,
              'Réservation rendue : vous aviez déjà accès à cette analyse');
    end if;
  else
    insert into public.unlocks (user_id, fixture_id, market_code, credits_spent, transaction_id)
    values (v_req.user_id, v_req.fixture_id, v_req.market_code, v_req.price, v_req.hold_transaction_id);
    update public.predictions p set is_locked = true
     where p.fixture_id = v_req.fixture_id and not p.is_locked
       and (v_req.market_code is null or p.market_code = v_req.market_code);
  end if;
  update public.generation_requests set status = 'succeeded', completed_at = now(), error = null where id = v_req.id;
  perform private.notify(v_req.user_id, 'generation_ready', 'Analyse IA prête',
    'Votre analyse est disponible sur la fiche du match.', '/matchs/' || v_req.fixture_id, 'generation:' || v_req.id);
  return jsonb_build_object('ok', true, 'status', 'succeeded', 'fixture_id', v_req.fixture_id);
end;
$function$;

-- ---------------------------------------------------------------------------
-- FIN-2 : journal des notifications de paiement et application vérifiée
-- ---------------------------------------------------------------------------
create table if not exists public.payment_events (
  id              bigint generated always as identity primary key,
  provider        text        not null check (provider in ('mock', 'fedapay', 'kkiapay')),
  event_id        text        not null check (char_length(event_id) between 1 and 200),
  provider_ref    text        check (provider_ref is null or char_length(provider_ref) <= 200),
  topup_id        uuid        references public.topups (id),
  reported_status text        not null check (reported_status in ('pending', 'succeeded', 'failed', 'cancelled')),
  amount_xof      integer     check (amount_xof is null or amount_xof >= 0),
  currency        text        check (currency is null or currency ~ '^[A-Z]{3}$'),
  outcome         text        not null default 'received'
                  check (outcome in ('received', 'applied', 'already_final', 'unknown_topup', 'amount_mismatch',
                                     'currency_mismatch', 'late_success_review', 'ignored_pending')),
  detail          jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint payment_events_unique_event unique (provider, event_id)
);

comment on table public.payment_events is
  'Journal des notifications de paiement (audit financier 01/12/2026). Une notification n''est traitée qu''une fois (provider, event_id). Écrit uniquement par apply_payment (service_role) ; lisible par les administrateurs.';

create index if not exists payment_events_topup_idx on public.payment_events (topup_id);
create index if not exists payment_events_review_idx on public.payment_events (created_at desc)
  where outcome in ('unknown_topup', 'amount_mismatch', 'currency_mismatch', 'late_success_review');

alter table public.payment_events enable row level security;
revoke all on table public.payment_events from anon, authenticated;
grant select on table public.payment_events to authenticated;

drop policy if exists payment_events_select_admin on public.payment_events;
create policy payment_events_select_admin on public.payment_events
  for select to authenticated using ((select public.is_admin()));

drop trigger if exists payment_events_set_updated_at on public.payment_events;
create trigger payment_events_set_updated_at before update on public.payment_events
  for each row execute function public.set_updated_at();

/**
 * Point d'entrée UNIQUE des notifications de paiement (webhooks).
 * 1. Rejeu : une notification déjà reçue (provider, event_id) n'est jamais retraitée.
 * 2. Recharge retrouvée par (provider, provider_ref) et verrouillée.
 * 3. Paiement réussi : le montant et la devise payés doivent être EXACTEMENT ceux
 *    de la recharge, sinon rien n'est crédité (à vérifier par un administrateur).
 * 4. Un « réussi » reçu après un échec / une annulation n'est pas crédité
 *    automatiquement : il est signalé pour vérification.
 * 5. Sinon apply_topup() (une seule écriture, idempotente).
 */
create or replace function public.apply_payment(
  p_provider text,
  p_event_id text,
  p_provider_ref text,
  p_status text,
  p_amount_xof integer,
  p_currency text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_event   bigint;
  v_topup   record;
  v_result  jsonb;
  v_curr    text := upper(btrim(coalesce(p_currency, '')));
begin
  if p_provider is null or p_provider not in ('mock', 'fedapay', 'kkiapay')
     or nullif(btrim(coalesce(p_event_id, '')), '') is null
     or nullif(btrim(coalesce(p_provider_ref, '')), '') is null
     or p_status is null or p_status not in ('pending', 'succeeded', 'failed', 'cancelled') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', 'Notification de paiement incomplète.');
  end if;

  insert into public.payment_events (provider, event_id, provider_ref, reported_status, amount_xof, currency)
  values (p_provider, left(btrim(p_event_id), 200), left(btrim(p_provider_ref), 200), p_status,
          p_amount_xof, nullif(v_curr, ''))
  on conflict (provider, event_id) do nothing
  returning id into v_event;
  if v_event is null then
    return jsonb_build_object('ok', true, 'duplicate', true, 'already_processed', true, 'code', 'DUPLICATE_EVENT');
  end if;

  select t.* into v_topup from public.topups t
   where t.provider = p_provider and t.provider_ref = btrim(p_provider_ref)
   for update;
  if not found then
    update public.payment_events set outcome = 'unknown_topup' where id = v_event;
    return jsonb_build_object('ok', false, 'code', 'UNKNOWN_TOPUP', 'message', 'Recharge inconnue.', 'event_id', v_event);
  end if;
  update public.payment_events set topup_id = v_topup.id where id = v_event;

  if p_status = 'pending' then
    update public.payment_events set outcome = 'ignored_pending' where id = v_event;
    return jsonb_build_object('ok', true, 'status', 'pending', 'already_processed', false, 'event_id', v_event);
  end if;

  if p_status = 'succeeded' then
    if p_amount_xof is distinct from v_topup.amount_xof then
      update public.payment_events
         set outcome = 'amount_mismatch',
             detail = jsonb_build_object('expected_xof', v_topup.amount_xof, 'received_xof', p_amount_xof)
       where id = v_event;
      return jsonb_build_object('ok', false, 'code', 'AMOUNT_MISMATCH', 'review', true, 'event_id', v_event,
                                'message', 'Montant payé différent du prix du pack : aucun crédit, vérification nécessaire.');
    end if;
    if v_curr <> 'XOF' then
      update public.payment_events
         set outcome = 'currency_mismatch', detail = jsonb_build_object('expected', 'XOF', 'received', v_curr)
       where id = v_event;
      return jsonb_build_object('ok', false, 'code', 'CURRENCY_MISMATCH', 'review', true, 'event_id', v_event,
                                'message', 'Devise inattendue : aucun crédit, vérification nécessaire.');
    end if;
    if v_topup.status in ('failed', 'cancelled') then
      update public.payment_events
         set outcome = 'late_success_review', detail = jsonb_build_object('topup_status', v_topup.status)
       where id = v_event;
      return jsonb_build_object('ok', false, 'code', 'LATE_SUCCESS_REVIEW', 'review', true, 'event_id', v_event,
                                'message', 'Paiement confirmé après un échec : à vérifier avant tout crédit.');
    end if;
  end if;

  v_result := public.apply_topup(v_topup.id, p_status::public.topup_status);
  update public.payment_events
     set outcome = case when coalesce((v_result ->> 'already_processed')::boolean, false) then 'already_final' else 'applied' end,
         detail = v_result
   where id = v_event;
  return v_result || jsonb_build_object('event_id', v_event);
end;
$$;

comment on function public.apply_payment(text, text, text, text, integer, text) is
  'Application vérifiée d''une notification de paiement (audit financier). service_role uniquement.';

revoke all on function public.apply_payment(text, text, text, text, integer, text) from public, anon, authenticated;
grant execute on function public.apply_payment(text, text, text, text, integer, text) to service_role;
