-- Annulation manuelle de 20261210100000_combo_settlement.sql (hors du dossier des migrations).
drop function if exists public.admin_combo_stats(integer);
drop function if exists public.settle_combo_legs();
