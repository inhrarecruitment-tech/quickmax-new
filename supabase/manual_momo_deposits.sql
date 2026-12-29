-- QuickMax manual MoMo deposits and browser push subscriptions
-- Run this once in Supabase SQL Editor. This creates storage and request records only.
-- It does NOT credit wallets. Wallet credit will be added only through a server-side,
-- owner-authorized approval function after the existing wallet schema is confirmed.

create table if not exists public.quickmax_deposit_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  requested_amount numeric(12,2) not null check (requested_amount >= 5),
  network text not null check (network in ('mtn', 'telecel', 'at')),
  status text not null default 'awaiting_payment'
    check (status in ('awaiting_payment', 'pending_review', 'underpaid', 'approved', 'rejected')),
  verified_amount numeric(12,2) not null default 0 check (verified_amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists quickmax_deposit_requests_user_created_idx
  on public.quickmax_deposit_requests (user_id, created_at desc);

create index if not exists quickmax_deposit_requests_status_created_idx
  on public.quickmax_deposit_requests (status, created_at desc);

create table if not exists public.quickmax_deposit_payments (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.quickmax_deposit_requests(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  network text not null check (network in ('mtn', 'telecel', 'at')),
  claimed_amount numeric(12,2) not null check (claimed_amount > 0),
  screenshot_path text not null,
  ocr_data jsonb not null default '{}'::jsonb,
  verified_amount numeric(12,2),
  status text not null default 'pending_review'
    check (status in ('pending_review', 'verified', 'rejected')),
  admin_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create index if not exists quickmax_deposit_payments_request_idx
  on public.quickmax_deposit_payments (request_id, created_at asc);

create table if not exists public.quickmax_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists quickmax_push_subscriptions_user_idx
  on public.quickmax_push_subscriptions (user_id);

alter table public.quickmax_deposit_requests enable row level security;
alter table public.quickmax_deposit_payments enable row level security;
alter table public.quickmax_push_subscriptions enable row level security;

drop policy if exists "Customers can read their QuickMax deposit requests" on public.quickmax_deposit_requests;
create policy "Customers can read their QuickMax deposit requests"
  on public.quickmax_deposit_requests for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Customers can read their QuickMax deposit payments" on public.quickmax_deposit_payments;
create policy "Customers can read their QuickMax deposit payments"
  on public.quickmax_deposit_payments for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Customers can manage their own QuickMax push subscriptions" on public.quickmax_push_subscriptions;
create policy "Customers can manage their own QuickMax push subscriptions"
  on public.quickmax_push_subscriptions for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'quickmax-deposit-receipts',
  'quickmax-deposit-receipts',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "Customers can upload their QuickMax deposit receipts" on storage.objects;
create policy "Customers can upload their QuickMax deposit receipts"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'quickmax-deposit-receipts'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Customers can view their QuickMax deposit receipts" on storage.objects;
create policy "Customers can view their QuickMax deposit receipts"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'quickmax-deposit-receipts'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
