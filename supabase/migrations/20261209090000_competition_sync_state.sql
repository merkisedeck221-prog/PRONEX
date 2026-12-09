-- ============================================================================
-- Rotation des synchronisations (09/12/2026)
-- ============================================================================
-- Avec 105 compétitions, sync-competitions / sync-fixtures / sync-standings
-- peuvent atteindre la limite de temps avant la fin de la liste. Chaque tâche
-- traite désormais d'abord les compétitions synchronisées le moins récemment :
-- celles de fin de liste ne sont plus oubliées.
--
-- Écrit uniquement par les tâches planifiées (service_role). Lecture admin.
-- ============================================================================

create table public.competition_sync_state (
  competition_id bigint not null references public.competitions (id) on delete cascade,
  job text not null check (job in ('sync-competitions', 'sync-fixtures', 'sync-standings')),
  synced_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (competition_id, job)
);

comment on table public.competition_sync_state is
  'Dernière tentative de synchronisation par compétition et par tâche (rotation : la plus ancienne passe en premier).';

alter table public.competition_sync_state enable row level security;

create policy competition_sync_state_admin_read on public.competition_sync_state
  for select to authenticated using (public.is_admin());

revoke all on public.competition_sync_state from anon, authenticated;
grant select on public.competition_sync_state to authenticated;

create trigger competition_sync_state_set_updated_at
  before update on public.competition_sync_state
  for each row execute function public.set_updated_at();
