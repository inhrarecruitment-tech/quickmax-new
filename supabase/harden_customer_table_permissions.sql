-- QuickMax customer-table permission hardening
-- Run once in Supabase SQL Editor as the project database owner.
-- This preserves customer reads and the intended support-ticket / push flows.
-- Worker server-side operations continue using the service_role key.

BEGIN;

-- Remove broad table privileges (including TRUNCATE, REFERENCES and TRIGGER)
-- from public/anonymous/authenticated roles on protected application tables.
REVOKE ALL PRIVILEGES ON TABLE
  public.admin_audit_logs,
  public.orders,
  public.profiles,
  public.qm2_price_overrides,
  public.quickmax_deposit_payments,
  public.quickmax_deposit_requests,
  public.quickmax_push_subscriptions,
  public.support_tickets,
  public.wallet_transactions,
  public.wallets
FROM PUBLIC, anon, authenticated;

-- Customers may read only rows allowed by the existing RLS policies.
GRANT SELECT ON TABLE
  public.orders,
  public.profiles,
  public.quickmax_deposit_payments,
  public.quickmax_deposit_requests,
  public.wallet_transactions,
  public.wallets
TO authenticated;

-- Profile editing is restricted to the full_name column.
GRANT UPDATE (full_name) ON TABLE public.profiles TO authenticated;

-- Support: customers may submit a ticket and read only their own tickets.
-- status uses its existing database default ('open').
GRANT SELECT, INSERT (user_id, subject, message)
ON TABLE public.support_tickets TO authenticated;

-- Push subscriptions: users can manage only their own rows via the existing
-- RLS ALL policy. No anonymous access.
GRANT SELECT, INSERT, UPDATE, DELETE
ON TABLE public.quickmax_push_subscriptions TO authenticated;

COMMIT;

-- Verify the resulting grants. Expected:
-- orders/profiles/deposit records/wallet records: authenticated SELECT only,
-- profiles: UPDATE on full_name only,
-- support_tickets: SELECT + INSERT on user_id/subject/message,
-- push_subscriptions: SELECT/INSERT/UPDATE/DELETE,
-- no anon grants; no authenticated grants on admin_audit_logs or price overrides.
SELECT
  grantee,
  table_name,
  privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee IN ('anon', 'authenticated')
  AND table_name IN (
    'profiles','wallets','wallet_transactions','orders',
    'admin_audit_logs','qm2_price_overrides','support_tickets',
    'quickmax_deposit_requests','quickmax_deposit_payments',
    'quickmax_push_subscriptions'
  )
ORDER BY table_name, grantee, privilege_type;

-- Column-level profile permission verification.
SELECT grantee, table_name, column_name, privilege_type
FROM information_schema.column_privileges
WHERE table_schema = 'public'
  AND table_name = 'profiles'
  AND grantee IN ('anon', 'authenticated')
ORDER BY grantee, column_name, privilege_type;
