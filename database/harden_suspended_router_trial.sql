-- A suspended router must not inherit an unexpired first-heartbeat trial.
-- Apply after router_trial_7500_billing.sql and
-- fix_voucher_redemption_reservation.sql. This is additive and does not touch
-- existing customer, voucher, or subscription records.

CREATE OR REPLACE FUNCTION private.router_subscription_is_active(p_device_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.router_subscriptions rs
    WHERE rs.device_id = p_device_id
      AND (
        (rs.status = 'active' AND rs.expires_at > now())
        OR (rs.status = 'pending' AND rs.trial_expires_at > now())
      )
  );
$function$;

REVOKE ALL ON FUNCTION private.router_subscription_is_active(uuid)
  FROM PUBLIC, anon, authenticated;

-- Keep the heartbeat authenticator and owner-facing status RPC consistent with
-- the shared helper. Fail closed if the expected prior implementation differs.
DO $migration$
DECLARE
  v_definition text;
  v_updated text;
BEGIN
  SELECT pg_get_functiondef(
    'private.authenticate_router_device(text)'::regprocedure
  ) INTO v_definition;

  IF v_definition !~ 'v_sub\.status\s*<>\s*''active''' THEN
    RAISE EXCEPTION 'Unexpected authenticate_router_device definition; inspect before applying';
  END IF;
  v_updated := regexp_replace(v_definition, 'v_sub\.status\s*<>\s*''active''', 'v_sub.status = ''pending''', 'g');
  IF v_updated !~ 'WHEN\s+v_sub\.status\s*=\s*''pending''\s+AND\s+v_sub\.trial_expires_at\s*>\s*now\(\)\s+THEN\s*''trial''' THEN
    IF v_updated !~ 'WHEN\s+v_sub\.trial_expires_at\s*>\s*now\(\)\s+THEN\s*''trial''' THEN
      RAISE EXCEPTION 'Unexpected authenticate_router_device trial status label; inspect before applying';
    END IF;
    v_updated := regexp_replace(v_updated, 'WHEN\s+v_sub\.trial_expires_at\s*>\s*now\(\)\s+THEN\s*''trial''',
      'WHEN v_sub.status = ''pending'' AND v_sub.trial_expires_at > now() THEN ''trial''', 'g');
  END IF;
  EXECUTE v_updated;

  SELECT pg_get_functiondef(
    'public.router_subscription_status(uuid)'::regprocedure
  ) INTO v_definition;

  IF v_definition !~ 'v_sub\.status\s*<>\s*''active''' THEN
    RAISE EXCEPTION 'Unexpected router_subscription_status definition; inspect before applying';
  END IF;
  v_updated := regexp_replace(v_definition, 'v_sub\.status\s*<>\s*''active''', 'v_sub.status = ''pending''', 'g');
  IF v_updated !~ 'WHEN\s+v_sub\.status\s*=\s*''pending''\s+AND\s+v_sub\.trial_expires_at\s*>\s*now\(\)\s+THEN\s*''trial''' THEN
    IF v_updated !~ 'WHEN\s+v_sub\.trial_expires_at\s*>\s*now\(\)\s+THEN\s*''trial''' THEN
      RAISE EXCEPTION 'Unexpected router_subscription_status trial status label; inspect before applying';
    END IF;
    v_updated := regexp_replace(v_updated, 'WHEN\s+v_sub\.trial_expires_at\s*>\s*now\(\)\s+THEN\s*''trial''',
      'WHEN v_sub.status = ''pending'' AND v_sub.trial_expires_at > now() THEN ''trial''', 'g');
  END IF;
  EXECUTE v_updated;

  SELECT pg_get_functiondef(
    'public.issue_paid_wifi_voucher_for_router(uuid,uuid,uuid,bigint,text,text,text)'::regprocedure
  ) INTO v_definition;

  IF v_definition !~ '\(rs\.status\s*<>\s*''active''\s+AND\s+rs\.trial_expires_at\s*>\s*now\(\)\)' THEN
    RAISE EXCEPTION 'Unexpected per-router voucher issuance definition; inspect before applying';
  END IF;
  v_updated := regexp_replace(
    v_definition,
    '\(rs\.status\s*<>\s*''active''\s+AND\s+rs\.trial_expires_at\s*>\s*now\(\)\)',
    '(rs.status = ''pending'' AND rs.trial_expires_at > now())'
  );
  EXECUTE v_updated;
END
$migration$;
