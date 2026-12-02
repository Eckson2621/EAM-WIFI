-- Make voucher redemption transactional with the router's actual acknowledgement.
-- Apply after router_trial_7500_billing.sql and enforce_per_router_vouchers.sql.
-- A voucher is reserved while a router event is pending, and becomes redeemed
-- only after MikroTik confirms that the Hotspot user exists.

CREATE TABLE IF NOT EXISTS public.voucher_redemption_reservations (
  voucher_id uuid PRIMARY KEY REFERENCES public.vouchers(id) ON DELETE RESTRICT,
  session_id uuid NOT NULL REFERENCES public.access_sessions(id) ON DELETE RESTRICT,
  state text NOT NULL CHECK (state IN ('pending', 'activated', 'retryable', 'manual_review')),
  cleanup_confirmed boolean NOT NULL DEFAULT false,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS voucher_redemption_reservations_session_idx
  ON public.voucher_redemption_reservations(session_id);

ALTER TABLE public.voucher_redemption_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voucher_redemption_reservations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.voucher_redemption_reservations FROM PUBLIC, anon, authenticated;

-- Trial-aware queue polling. Expired final leases are closed as manual-review
-- cases instead of remaining permanently stuck in processing.
CREATE OR REPLACE FUNCTION private.claim_router_events(p_token_hash text, p_limit integer DEFAULT 20)
RETURNS TABLE(id uuid, session_id uuid, event_type text, event_payload jsonb, occurred_at timestamptz, attempt_count integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_device_id uuid;
  v_subscription_active boolean;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50 THEN
    RAISE EXCEPTION 'Event batch size must be between 1 and 50' USING errcode = '22023';
  END IF;

  SELECT c.device_id INTO v_device_id
  FROM private.router_device_credentials c
  WHERE c.token_hash = p_token_hash AND c.revoked_at IS NULL AND c.expires_at > now()
  ORDER BY c.created_at DESC LIMIT 1;
  IF v_device_id IS NULL THEN
    RAISE EXCEPTION 'Router credential is invalid or expired' USING errcode = '28000';
  END IF;
  PERFORM private.authenticate_router_device(p_token_hash);
  v_subscription_active := private.router_subscription_is_active(v_device_id);

  -- A router that disappears after its fifth claim cannot leave a reservation
  -- looking active forever. We cannot infer whether RouterOS applied the user,
  -- so retain the voucher and require an administrator to inspect the router.
  WITH exhausted AS (
    UPDATE public.router_events e
    SET processing_status = 'failed',
        processed_at = now(),
        claimed_at = NULL,
        last_error = 'Final router acknowledgement lease expired; administrator review required'
    WHERE e.device_id = v_device_id
      AND e.processing_status = 'processing'
      AND e.attempt_count >= 5
      AND e.claimed_at < now() - interval '2 minutes'
    RETURNING e.session_id, e.event_type, e.event_payload
  )
  UPDATE public.voucher_redemption_reservations r
  SET state = 'manual_review',
      cleanup_confirmed = false,
      last_error = 'Router acknowledgement was lost after the final attempt; inspect the physical router before retrying.',
      updated_at = now()
  FROM exhausted x
  WHERE x.event_type = 'voucher_redemption_requested'
    AND r.voucher_id = nullif(x.event_payload->>'voucher_id', '')::uuid
    AND r.session_id = x.session_id
    AND r.state = 'pending';

  UPDATE public.access_sessions s
  SET session_status = 'blocked', disconnected_at = now(), updated_at = now()
  WHERE s.device_id = v_device_id
    AND s.session_status = 'queued'
    AND EXISTS (
      SELECT 1 FROM public.router_events e
      WHERE e.session_id = s.id
        AND e.event_type = 'voucher_redemption_requested'
        AND e.processing_status = 'failed'
        AND e.attempt_count >= 5
        AND e.last_error LIKE 'Final router acknowledgement lease expired%'
    );

  IF v_subscription_active THEN
    INSERT INTO public.router_events(organization_id, device_id, session_id, event_type, event_payload)
    SELECT s.organization_id, s.device_id, s.id, 'session_expiry_requested',
           jsonb_build_object('username', s.username, 'reason', 'package_expiry')
    FROM public.access_sessions s
    WHERE s.device_id = v_device_id
      AND s.session_status IN ('queued', 'active')
      AND s.expires_at IS NOT NULL AND s.expires_at <= now()
      AND NOT EXISTS (
        SELECT 1 FROM public.router_events e
        WHERE e.session_id = s.id AND e.event_type = 'session_expiry_requested'
          AND e.processing_status IN ('pending', 'processing', 'processed')
      );
  ELSE
    INSERT INTO public.router_events(organization_id, device_id, session_id, event_type, event_payload)
    SELECT s.organization_id, s.device_id, s.id, 'session_expiry_requested',
           jsonb_build_object('username', s.username, 'reason', 'router_subscription_expired')
    FROM public.access_sessions s
    WHERE s.device_id = v_device_id
      AND s.session_status IN ('queued', 'active', 'paused')
      AND NOT EXISTS (
        SELECT 1 FROM public.router_events e
        WHERE e.session_id = s.id AND e.event_type = 'session_expiry_requested'
          AND e.event_payload->>'reason' = 'router_subscription_expired'
          AND e.processing_status IN ('pending', 'processing', 'processed')
      );
  END IF;

  RETURN QUERY
  WITH claimable AS (
    SELECT e.id
    FROM public.router_events e
    WHERE e.device_id = v_device_id
      AND (v_subscription_active OR e.event_type = 'session_expiry_requested')
      AND (e.processing_status = 'pending'
        OR (e.processing_status = 'processing' AND e.claimed_at < now() - interval '2 minutes'))
      AND e.attempt_count < 5
    ORDER BY e.occurred_at
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  )
  UPDATE public.router_events e
  SET processing_status = 'processing',
      claimed_at = now(),
      attempt_count = e.attempt_count + 1
  FROM claimable c
  WHERE e.id = c.id
  RETURNING e.id, e.session_id, e.event_type, e.event_payload, e.occurred_at, e.attempt_count;
END;
$function$;


CREATE OR REPLACE FUNCTION private.redeem_wifi_voucher(p_slug text, p_code text, p_mac_address text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_org public.organizations%rowtype;
  v_voucher public.vouchers%rowtype;
  v_package public.wifi_packages%rowtype;
  v_customer_id uuid;
  v_session_id uuid;
  v_device_id uuid;
  v_site_id uuid;
  v_username text;
  v_attempts integer;
  v_mac macaddr;
  v_expires_at timestamptz;
  v_reservation_state text;
BEGIN
  IF coalesce(p_slug, '') !~ '^[a-z0-9-]{3,80}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Wi-Fi site not found.');
  END IF;
  IF coalesce(p_code, '') !~ '^EW[A-F0-9]{16,24}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Voucher code is not valid.');
  END IF;
  IF coalesce(p_mac_address, '') !~* '^([0-9a-f]{2}:){5}[0-9a-f]{2}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Router client MAC address is required.');
  END IF;

  v_mac := lower(p_mac_address)::macaddr;
  INSERT INTO public.voucher_redemption_limits(mac_address, attempts, window_started_at)
  VALUES (v_mac, 1, now())
  ON CONFLICT (mac_address) DO UPDATE SET
    attempts = CASE
      WHEN public.voucher_redemption_limits.window_started_at < now() - interval '10 minutes' THEN 1
      ELSE public.voucher_redemption_limits.attempts + 1
    END,
    window_started_at = CASE
      WHEN public.voucher_redemption_limits.window_started_at < now() - interval '10 minutes' THEN now()
      ELSE public.voucher_redemption_limits.window_started_at
    END,
    updated_at = now()
  RETURNING attempts INTO v_attempts;
  IF v_attempts > 5 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Too many attempts. Wait 10 minutes and try again.');
  END IF;

  SELECT o.* INTO v_org
  FROM public.hotspot_sites hs
  JOIN public.organizations o ON o.id = hs.organization_id
  WHERE hs.slug = p_slug AND hs.status = 'active' AND o.status = 'active'
  FOR SHARE OF o;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This Wi-Fi service is temporarily unavailable.');
  END IF;

  SELECT hs.id INTO v_site_id
  FROM public.hotspot_sites hs
  WHERE hs.organization_id = v_org.id AND hs.slug = p_slug AND hs.status = 'active';
  IF v_site_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Wi-Fi site not found.');
  END IF;

  SELECT * INTO v_voucher
  FROM public.vouchers v
  WHERE v.organization_id = v_org.id AND v.code_hash = md5(upper(p_code))
  FOR UPDATE;
  IF NOT FOUND OR v_voucher.status <> 'unused'
     OR (v_voucher.expires_at IS NOT NULL AND v_voucher.expires_at <= now()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Voucher is invalid, expired, or already used.');
  END IF;
  IF v_voucher.device_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This voucher is not assigned to a router. Contact the Wi-Fi business.');
  END IF;

  SELECT d.id INTO v_device_id
  FROM public.network_devices d
  WHERE d.id = v_voucher.device_id
    AND d.organization_id = v_org.id
    AND d.site_id = v_site_id
    AND d.vendor = 'mikrotik'
    AND d.connection_status = 'online'
    AND d.last_seen_at > now() - interval '2 minutes'
    AND private.router_subscription_is_active(d.id);
  IF v_device_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'The router assigned to this voucher is offline or its trial/subscription has expired.');
  END IF;

  SELECT r.state INTO v_reservation_state
  FROM public.voucher_redemption_reservations r
  WHERE r.voucher_id = v_voucher.id
  FOR UPDATE;
  IF v_reservation_state IN ('pending', 'activated', 'manual_review') THEN
    RETURN jsonb_build_object('ok', false, 'error',
      CASE v_reservation_state
        WHEN 'pending' THEN 'This voucher is already being activated. Wait a moment and reconnect.'
        WHEN 'activated' THEN 'Voucher has already been used.'
        ELSE 'This voucher needs administrator review before it can be used again.'
      END);
  END IF;

  SELECT * INTO v_package
  FROM public.wifi_packages p
  WHERE p.id = v_voucher.package_id AND p.organization_id = v_org.id AND p.is_active = true;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This voucher package is no longer available.');
  END IF;

  INSERT INTO public.wifi_customers(organization_id, mac_address, status)
  VALUES (v_org.id, v_mac, 'active')
  ON CONFLICT (organization_id, mac_address) WHERE mac_address IS NOT NULL
  DO UPDATE SET status = 'active', updated_at = now()
  RETURNING id INTO v_customer_id;

  v_username := 'EW' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16));
  v_expires_at := CASE
    WHEN v_package.session_mode = 'wall_clock' THEN now() + make_interval(secs => v_package.duration_seconds)
    WHEN v_package.validity_seconds IS NOT NULL THEN now() + make_interval(secs => v_package.validity_seconds)
    ELSE NULL
  END;

  INSERT INTO public.access_sessions(
    organization_id, customer_id, package_id, device_id, username,
    session_status, remaining_seconds, expires_at, mac_address
  )
  VALUES (
    v_org.id, v_customer_id, v_package.id, v_device_id, v_username,
    'queued', v_package.duration_seconds, v_expires_at, v_mac
  )
  RETURNING id INTO v_session_id;

  IF v_reservation_state = 'retryable' THEN
    UPDATE public.voucher_redemption_reservations
    SET session_id = v_session_id, state = 'pending', cleanup_confirmed = false,
        last_error = NULL, updated_at = now()
    WHERE voucher_id = v_voucher.id AND state = 'retryable';
  ELSE
    INSERT INTO public.voucher_redemption_reservations(voucher_id, session_id, state)
    VALUES (v_voucher.id, v_session_id, 'pending');
  END IF;

  INSERT INTO public.router_events(organization_id, device_id, session_id, event_type, event_payload)
  VALUES (
    v_org.id, v_device_id, v_session_id, 'voucher_redemption_requested',
    jsonb_build_object(
      'voucher_id', v_voucher.id,
      'username', v_username,
      'password', v_username,
      'mac_address', v_mac::text,
      'duration_seconds', v_package.duration_seconds,
      'validity_seconds', v_package.validity_seconds,
      'valid_until', v_expires_at,
      'session_mode', v_package.session_mode,
      'data_limit_bytes', v_package.data_limit_bytes,
      'speed_down_kbps', v_package.speed_down_kbps,
      'speed_up_kbps', v_package.speed_up_kbps,
      'max_devices', v_package.max_devices,
      'package_name', v_package.name
    )
  );

  RETURN jsonb_build_object(
    'ok', true, 'session_id', v_session_id, 'status', 'queued',
    'username', v_username, 'password', v_username, 'valid_until', v_expires_at,
    'message', 'Voucher accepted. Connecting you to the Wi-Fi network now.'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION private.complete_router_event(
  p_token_hash text,
  p_event_id uuid,
  p_success boolean,
  p_result_payload jsonb DEFAULT '{}'::jsonb,
  p_error text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_device_id uuid;
  v_attempts integer;
  v_type text;
  v_session uuid;
  v_payload jsonb;
  v_active boolean;
  v_voucher_id uuid;
  v_customer_id uuid;
  v_reservation_state text;
  v_cleanup_confirmed boolean;
BEGIN
  SELECT c.device_id INTO v_device_id
  FROM private.router_device_credentials c
  WHERE c.token_hash = p_token_hash AND c.revoked_at IS NULL AND c.expires_at > now()
  ORDER BY c.created_at DESC LIMIT 1;
  IF v_device_id IS NULL THEN
    RAISE EXCEPTION 'Router credential is invalid or expired' USING errcode = '28000';
  END IF;
  PERFORM private.authenticate_router_device(p_token_hash);
  v_active := private.router_subscription_is_active(v_device_id);

  SELECT e.attempt_count, e.event_type, e.session_id, e.event_payload
  INTO v_attempts, v_type, v_session, v_payload
  FROM public.router_events e
  WHERE e.id = p_event_id AND e.device_id = v_device_id AND e.processing_status = 'processing'
    AND (v_active OR e.event_type = 'session_expiry_requested')
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  IF v_type = 'voucher_redemption_requested' AND v_session IS NOT NULL THEN
    v_voucher_id := nullif(v_payload->>'voucher_id', '')::uuid;
    -- Events created before this migration have no voucher_id. They were
    -- already consumed by the legacy flow, so finish their session without
    -- trying to create or alter a reservation retroactively.
    IF v_voucher_id IS NOT NULL THEN
      SELECT r.state INTO v_reservation_state
      FROM public.voucher_redemption_reservations r
      WHERE r.voucher_id = v_voucher_id AND r.session_id = v_session
      FOR UPDATE;
      IF NOT FOUND OR v_reservation_state <> 'pending' THEN
        RAISE EXCEPTION 'Voucher reservation does not match the active router event';
      END IF;
    END IF;
  END IF;

  IF p_success AND v_type = 'voucher_redemption_requested' THEN
    SELECT s.customer_id INTO v_customer_id
    FROM public.access_sessions s
    WHERE s.id = v_session AND s.device_id = v_device_id AND s.session_status = 'queued'
    FOR UPDATE;
    IF v_customer_id IS NULL THEN
      RAISE EXCEPTION 'Queued voucher session was not found';
    END IF;
    IF v_voucher_id IS NOT NULL THEN
      UPDATE public.vouchers
      SET status = 'redeemed', redeemed_by_customer_id = v_customer_id, redeemed_at = now()
      WHERE id = v_voucher_id AND status = 'unused';
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Voucher is no longer available for activation';
      END IF;
      UPDATE public.voucher_redemption_reservations
      SET state = 'activated', cleanup_confirmed = true, updated_at = now()
      WHERE voucher_id = v_voucher_id AND session_id = v_session AND state = 'pending';
    END IF;
    UPDATE public.access_sessions
    SET session_status = 'active', connected_at = coalesce(connected_at, now()),
        last_accounted_at = now(), updated_at = now()
    WHERE id = v_session AND device_id = v_device_id AND session_status = 'queued';
  ELSIF p_success AND v_session IS NOT NULL AND v_type = 'session_expiry_requested' THEN
    UPDATE public.access_sessions
    SET session_status = 'blocked', remaining_seconds = 0,
        disconnected_at = coalesce(disconnected_at, now()), updated_at = now()
    WHERE id = v_session AND device_id = v_device_id
      AND session_status IN ('queued', 'active', 'paused');
  ELSIF NOT p_success AND v_session IS NOT NULL AND v_attempts >= 5 THEN
    UPDATE public.access_sessions
    SET session_status = 'blocked', disconnected_at = now(), updated_at = now()
    WHERE id = v_session AND device_id = v_device_id AND session_status = 'queued';

    IF v_type = 'voucher_redemption_requested' AND v_voucher_id IS NOT NULL THEN
      v_cleanup_confirmed := coalesce((p_result_payload->>'cleanup_succeeded')::boolean, false);
      UPDATE public.voucher_redemption_reservations
      SET state = CASE WHEN v_cleanup_confirmed THEN 'retryable' ELSE 'manual_review' END,
          cleanup_confirmed = v_cleanup_confirmed,
          last_error = left(coalesce(p_error, 'Router failed to apply event'), 1000),
          updated_at = now()
      WHERE voucher_id = v_voucher_id AND session_id = v_session AND state = 'pending';
    END IF;
  END IF;

  UPDATE public.router_events
  SET processing_status = CASE
        WHEN p_success THEN 'processed'
        WHEN v_attempts >= 5 THEN 'failed'
        ELSE 'pending'
      END,
      processed_at = CASE WHEN p_success OR v_attempts >= 5 THEN now() ELSE NULL END,
      claimed_at = NULL,
      last_error = CASE WHEN p_success THEN NULL ELSE left(coalesce(p_error, 'Router failed to apply event'), 1000) END,
      result_payload = coalesce(p_result_payload, '{}'::jsonb)
  WHERE id = p_event_id AND device_id = v_device_id AND processing_status = 'processing';

  RETURN FOUND;
END;
$function$;


-- Surface pending, retryable and uncertain voucher activations to Super Admin health.
create or replace function private.platform_admin_system_health()
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare v_result jsonb;
begin
 if auth.uid() is null or not private.is_platform_admin() then
  raise exception 'Platform administrator permission required' using errcode='42501';
 end if;
 select jsonb_build_object(
  'checked_at',now(),
  'businesses_total',(select count(*) from public.organizations),
  'businesses_active',(select count(*) from public.organizations where status='active'),
  'businesses_pending',(select count(*) from public.organizations where status='pending'),
  'routers_total',(select count(*) from public.network_devices),
  'routers_online',(select count(*) from public.network_devices where connection_status='online' and last_seen_at>now()-interval '2 minutes'),
  'routers_stale',(select count(*) from public.network_devices where connection_status='online' and (last_seen_at is null or last_seen_at<=now()-interval '2 minutes')),
  'routers_offline',(select count(*) from public.network_devices where connection_status in ('offline','error')),
  'routers_not_configured',(select count(*) from public.network_devices where connection_status in ('not_configured','pairing_pending')),
  'router_events_pending',(select count(*) from public.router_events where processing_status='pending'),
  'router_events_processing',(select count(*) from public.router_events where processing_status='processing'),
  'router_events_failed',(select count(*) from public.router_events where processing_status='failed'),
  'sessions_queued',(select count(*) from public.access_sessions where session_status='queued'),
  'sessions_active',(select count(*) from public.access_sessions where session_status='active'),
  'sessions_expired',(select count(*) from public.access_sessions where session_status='expired'),
  'sessions_blocked',(select count(*) from public.access_sessions where session_status='blocked'),
  'vouchers_unused',(select count(*) from public.vouchers where status='unused'),
  'vouchers_redeemed',(select count(*) from public.vouchers where status='redeemed'),
  'voucher_reservations_pending',(select count(*) from public.voucher_redemption_reservations where state='pending'),
  'voucher_reservations_retryable',(select count(*) from public.voucher_redemption_reservations where state='retryable'),
  'voucher_reservations_manual_review',(select count(*) from public.voucher_redemption_reservations where state='manual_review'),
  'support_new',(select count(*) from public.support_messages where status='new'),
  'subscriptions_active',(select count(*) from public.router_subscriptions where status='active' and expires_at>now()),
  'subscriptions_expired',(select count(*) from public.router_subscriptions where status='active' and expires_at<=now()),
  'subscriptions_pending',(select count(*) from public.router_subscriptions where status in ('pending','suspended'))
 ) into v_result;
 return v_result;
end $$;

-- Keep manual voucher issuance aligned with the current TSh 7,500/router billing
-- and the five-minute first-heartbeat trial. The earlier per-router function
-- checked only paid subscriptions and incorrectly displayed the retired TSh 6,000 fee.
CREATE OR REPLACE FUNCTION public.issue_paid_wifi_voucher_for_router(
  p_organization_id uuid,
  p_device_id uuid,
  p_package_id uuid,
  p_amount_paid bigint,
  p_payment_method text,
  p_customer_phone text DEFAULT NULL,
  p_payment_reference text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_package public.wifi_packages%rowtype;
  v_device public.network_devices%rowtype;
  v_code text;
  v_hash text;
  v_voucher_id uuid;
  v_sale_id uuid;
  v_attempt integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING errcode = '28000';
  END IF;
  IF NOT public.is_org_admin(p_organization_id) THEN
    RAISE EXCEPTION 'Organization administrator permission required' USING errcode = '42501';
  END IF;
  IF p_payment_method NOT IN ('cash', 'mobile_money', 'bank_transfer', 'other') THEN
    RAISE EXCEPTION 'Unsupported payment method' USING errcode = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.organizations
    WHERE id = p_organization_id AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'Business is not active' USING errcode = '23514';
  END IF;

  SELECT d.* INTO v_device
  FROM public.network_devices d
  WHERE d.id = p_device_id AND d.organization_id = p_organization_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Router does not belong to this business' USING errcode = '23503';
  END IF;
  -- Check the subscription row directly. The private helper is deliberately
  -- not executable by authenticated clients, and this invoker function must
  -- not depend on a privilege the business owner does not have.
  IF NOT EXISTS (
    SELECT 1
    FROM public.router_subscriptions rs
    WHERE rs.device_id = p_device_id
      AND (
        (rs.status = 'active' AND rs.expires_at > now())
        OR (rs.status <> 'active' AND rs.trial_expires_at > now())
      )
  ) THEN
    RAISE EXCEPTION 'Router trial or subscription has expired. Subscription is TSh 7,500 per router per month.' USING errcode = '23514';
  END IF;

  SELECT * INTO v_package
  FROM public.wifi_packages
  WHERE id = p_package_id AND organization_id = p_organization_id AND is_active = true
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active package not found' USING errcode = '22023';
  END IF;
  IF p_amount_paid IS DISTINCT FROM v_package.price_tzs THEN
    RAISE EXCEPTION 'Amount paid must match package price' USING errcode = '23514';
  END IF;
  IF p_customer_phone IS NOT NULL AND length(trim(p_customer_phone)) > 30 THEN
    RAISE EXCEPTION 'Customer phone is too long' USING errcode = '22023';
  END IF;
  IF p_payment_reference IS NOT NULL AND length(trim(p_payment_reference)) > 120 THEN
    RAISE EXCEPTION 'Payment reference is too long' USING errcode = '22023';
  END IF;

  FOR v_attempt IN 1..10 LOOP
    v_code := 'EW' || upper(substr(
      replace(gen_random_uuid()::text, '-', '') ||
      replace(gen_random_uuid()::text, '-', ''),
      1, 24
    ));
    v_hash := md5(v_code);
    INSERT INTO public.vouchers(
      organization_id, device_id, package_id, code_hash, code_hint, status, created_by
    )
    VALUES (
      p_organization_id, p_device_id, p_package_id, v_hash, right(v_code, 4), 'unused', v_user_id
    )
    ON CONFLICT (code_hash) DO NOTHING
    RETURNING id INTO v_voucher_id;
    IF v_voucher_id IS NOT NULL THEN
      EXIT;
    END IF;
  END LOOP;

  IF v_voucher_id IS NULL THEN
    RAISE EXCEPTION 'Could not generate unique voucher code';
  END IF;

  INSERT INTO public.voucher_sales(
    organization_id, device_id, voucher_id, package_id, customer_phone,
    amount_paid, payment_method, payment_reference, confirmed_by
  )
  VALUES (
    p_organization_id, p_device_id, v_voucher_id, p_package_id,
    nullif(trim(p_customer_phone), ''), p_amount_paid, p_payment_method,
    nullif(trim(p_payment_reference), ''), v_user_id
  )
  RETURNING id INTO v_sale_id;

  RETURN jsonb_build_object(
    'sale_id', v_sale_id,
    'voucher_id', v_voucher_id,
    'device_id', p_device_id,
    'code', v_code,
    'package_name', v_package.name,
    'amount_paid', p_amount_paid,
    'payment_method', p_payment_method,
    'status', 'unused'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.issue_paid_wifi_voucher_for_router(
  uuid, uuid, uuid, bigint, text, text, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_paid_wifi_voucher_for_router(
  uuid, uuid, uuid, bigint, text, text, text
) TO authenticated;
