-- QuickMax instant customer refunds with 90-second and 10-minute safeguards.
-- Run this complete script once in Supabase SQL Editor.

CREATE OR REPLACE FUNCTION public.refund_quickmax_order(
  p_order_id uuid,
  p_provider_status text,
  p_provider_confirmed boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_transaction_id uuid;
  v_age_seconds numeric;
BEGIN
  IF p_provider_status IS NULL OR length(trim(p_provider_status)) = 0 THEN
    RAISE EXCEPTION 'Provider status is required';
  END IF;

  SELECT * INTO v_order
    FROM public.orders
   WHERE id = p_order_id
   FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF v_order.refunded_at IS NOT NULL THEN RETURN false; END IF;
  IF v_order.status NOT IN ('pending', 'processing', 'failed', 'completed') THEN
    RAISE EXCEPTION 'Order is not eligible for refund';
  END IF;
  IF v_order.supplier_reference IS NULL THEN
    RAISE EXCEPTION 'Supplier order reference is missing';
  END IF;
  IF v_order.sms_code IS NOT NULL AND length(trim(v_order.sms_code)) > 0 THEN
    RAISE EXCEPTION 'Cannot refund an order after an SMS code has arrived';
  END IF;
  IF v_order.amount <= 0 THEN RAISE EXCEPTION 'Invalid order refund amount'; END IF;

  v_age_seconds := extract(epoch FROM (now() - v_order.created_at));

  IF p_provider_confirmed IS TRUE THEN
    NULL;
  ELSIF p_provider_confirmed IS FALSE AND p_provider_status = 'CUSTOMER_CANCEL_REQUESTED' THEN
    IF v_age_seconds < 90 THEN
      RAISE EXCEPTION 'Customer cancellation is available after 90 seconds';
    END IF;
  ELSIF p_provider_confirmed IS FALSE AND p_provider_status = 'AUTO_CANCEL_10_MIN' THEN
    IF v_age_seconds < 600 THEN
      RAISE EXCEPTION 'Automatic cancellation is available after 10 minutes';
    END IF;
  ELSE
    RAISE EXCEPTION 'Unconfirmed refund request is not authorized';
  END IF;

  PERFORM 1 FROM public.wallets WHERE user_id = v_order.user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Customer wallet not found'; END IF;

  INSERT INTO public.wallet_transactions (
    user_id, type, amount, reference, status, description
  )
  VALUES (
    v_order.user_id, 'refund', v_order.amount,
    'QM-REFUND-' || v_order.reference, 'successful',
    CASE
      WHEN p_provider_confirmed IS TRUE THEN 'Refund after confirmed supplier cancellation or expiry'
      WHEN p_provider_status = 'AUTO_CANCEL_10_MIN' THEN 'Automatic ten-minute no-code refund; supplier cancellation follow-up pending'
      ELSE 'Customer-requested instant refund; supplier cancellation follow-up pending'
    END
  )
  ON CONFLICT (reference) DO NOTHING
  RETURNING id INTO v_transaction_id;

  IF v_transaction_id IS NULL THEN RETURN false; END IF;

  UPDATE public.wallets
     SET balance = balance + v_order.amount, updated_at = now()
   WHERE user_id = v_order.user_id;

  UPDATE public.orders
     SET status = 'cancelled',
         provider_status = CASE
           WHEN p_provider_confirmed IS TRUE THEN p_provider_status
           ELSE 'CANCEL_REQUESTED'
         END,
         refunded_at = now(),
         updated_at = now()
   WHERE id = p_order_id;

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.refund_quickmax_order(uuid, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.refund_quickmax_order(uuid, text, boolean) FROM anon;
REVOKE ALL ON FUNCTION public.refund_quickmax_order(uuid, text, boolean) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.refund_quickmax_order(uuid, text, boolean) TO service_role;
