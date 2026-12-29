-- QuickMax manual MoMo wallet approval (run after manual_momo_deposits.sql)
-- Only the authenticated QuickMax owner can approve through the Worker.
-- The Worker uses the Supabase service role; this RPC is not exposed to customers.

create or replace function public.approve_quickmax_momo_deposit(
  p_request_id uuid,
  p_actor_user_id uuid,
  p_admin_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_request public.quickmax_deposit_requests%rowtype;
  v_verified numeric(12,2);
  v_transaction_id uuid;
  v_balance numeric(12,2);
begin
  if p_actor_user_id is distinct from '9d0e18fd-68fb-4e32-bdcd-41d6dfacea32'::uuid then
    raise exception 'Owner authorization failed';
  end if;

  select *
    into v_request
    from public.quickmax_deposit_requests
   where id = p_request_id
   for update;

  if not found then
    raise exception 'Deposit request not found';
  end if;

  if v_request.status = 'approved' then
    raise exception 'This deposit request has already been approved';
  end if;

  if v_request.status = 'rejected' then
    raise exception 'Rejected deposit requests cannot be approved';
  end if;

  select coalesce(sum(verified_amount), 0)::numeric(12,2)
    into v_verified
    from public.quickmax_deposit_payments
   where request_id = p_request_id
     and user_id = v_request.user_id
     and status = 'verified'
     and verified_amount is not null;

  if v_verified < v_request.requested_amount then
    raise exception 'Verified payments are incomplete. Outstanding amount: %',
      (v_request.requested_amount - v_verified);
  end if;

  if v_verified > v_request.requested_amount then
    raise exception 'Verified payments exceed the requested amount. Resolve the overpayment before approval.';
  end if;

  select balance
    into v_balance
    from public.wallets
   where user_id = v_request.user_id
   for update;

  if not found then
    raise exception 'Customer wallet not found';
  end if;

  insert into public.wallet_transactions (
    user_id, type, amount, reference, status, description
  )
  values (
    v_request.user_id,
    'deposit',
    v_verified,
    'QM-MOMO-' || replace(p_request_id::text, '-', ''),
    'successful',
    'Verified manual MoMo deposit'
  )
  on conflict (reference) do nothing
  returning id into v_transaction_id;

  if v_transaction_id is null then
    raise exception 'This MoMo deposit has already been credited';
  end if;

  update public.wallets
     set balance = balance + v_verified,
         updated_at = now()
   where user_id = v_request.user_id;

  update public.quickmax_deposit_requests
     set status = 'approved',
         verified_amount = v_verified,
         updated_at = now()
   where id = p_request_id;

  insert into public.admin_audit_logs (
    actor_user_id, target_user_id, event_type, details
  )
  values (
    p_actor_user_id,
    v_request.user_id,
    'momo_deposit_approved',
    jsonb_build_object(
      'request_id', p_request_id,
      'amount', v_verified,
      'balance_before', v_balance,
      'balance_after', v_balance + v_verified,
      'admin_note', left(coalesce(p_admin_note, ''), 500)
    )
  );

  return jsonb_build_object(
    'success', true,
    'transaction_id', v_transaction_id,
    'amount', v_verified,
    'balance_before', v_balance,
    'balance_after', v_balance + v_verified
  );
end;
$function$;

revoke all on function public.approve_quickmax_momo_deposit(uuid, uuid, text) from public;
revoke all on function public.approve_quickmax_momo_deposit(uuid, uuid, text) from anon;
revoke all on function public.approve_quickmax_momo_deposit(uuid, uuid, text) from authenticated;
grant execute on function public.approve_quickmax_momo_deposit(uuid, uuid, text) to service_role;
