-- Start the calendar validity clock only after RouterOS confirms first activation.
-- Connected-time packages retain a separate remaining_seconds quota.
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
BEGIN
 IF coalesce(p_slug,'') !~ '^[a-z0-9-]{3,80}$' THEN
  RETURN jsonb_build_object('ok',false,'error','Wi-Fi site not found.');
 END IF;
 IF coalesce(p_code,'') !~ '^EW[A-F0-9]{16,24}$' THEN
  RETURN jsonb_build_object('ok',false,'error','Voucher code is not valid.');
 END IF;
 IF coalesce(p_mac_address,'') !~* '^([0-9a-f]{2}:){5}[0-9a-f]{2}$' THEN
  RETURN jsonb_build_object('ok',false,'error','Router client MAC address is required.');
 END IF;
 v_mac:=lower(p_mac_address)::macaddr;

 INSERT INTO public.voucher_redemption_limits(mac_address,attempts,window_started_at)
 VALUES(v_mac,1,now())
 ON CONFLICT(mac_address) DO UPDATE SET
  attempts=CASE WHEN public.voucher_redemption_limits.window_started_at<now()-interval '10 minutes'
   THEN 1 ELSE public.voucher_redemption_limits.attempts+1 END,
  window_started_at=CASE WHEN public.voucher_redemption_limits.window_started_at<now()-interval '10 minutes'
   THEN now() ELSE public.voucher_redemption_limits.window_started_at END,
  updated_at=now()
 RETURNING attempts INTO v_attempts;
 IF v_attempts>5 THEN
  RETURN jsonb_build_object('ok',false,'error','Too many attempts. Wait 10 minutes and try again.');
 END IF;

 SELECT o.* INTO v_org
 FROM public.organizations o
 JOIN public.hotspot_sites hs ON hs.organization_id=o.id
 WHERE hs.slug=p_slug AND hs.status='active' AND o.status='active'
 FOR SHARE OF o;
 IF NOT FOUND THEN
  RETURN jsonb_build_object('ok',false,'error','This Wi-Fi service is temporarily unavailable.');
 END IF;
 SELECT hs.id INTO v_site_id FROM public.hotspot_sites hs
 WHERE hs.organization_id=v_org.id AND hs.slug=p_slug AND hs.status='active';
 IF v_site_id IS NULL THEN
  RETURN jsonb_build_object('ok',false,'error','Wi-Fi site not found.');
 END IF;

 SELECT * INTO v_voucher FROM public.vouchers v
 WHERE v.organization_id=v_org.id AND v.code_hash=md5(upper(p_code))
 FOR UPDATE;
 IF NOT FOUND OR v_voucher.status<>'unused'
  OR (v_voucher.expires_at IS NOT NULL AND v_voucher.expires_at<=now()) THEN
  RETURN jsonb_build_object('ok',false,'error','Voucher is invalid, expired, or already used.');
 END IF;
 IF v_voucher.device_id IS NULL THEN
  RETURN jsonb_build_object('ok',false,'error','This voucher is not assigned to a router. Contact the Wi-Fi business.');
 END IF;

 v_device_id:=v_voucher.device_id;
 IF NOT EXISTS(
  SELECT 1 FROM public.network_devices d
  JOIN public.router_subscriptions rs ON rs.device_id=d.id
  WHERE d.id=v_device_id AND d.organization_id=v_org.id AND d.site_id=v_site_id
   AND d.vendor='mikrotik' AND d.connection_status='online'
   AND d.last_seen_at>now()-interval '2 minutes'
   AND ((rs.status='active' AND rs.expires_at>now())
     OR (rs.status<>'active' AND rs.trial_expires_at>now()))
 ) THEN
  RETURN jsonb_build_object('ok',false,'error','The router assigned to this voucher is offline or its trial/subscription has expired.');
 END IF;

 SELECT * INTO v_package FROM public.wifi_packages p
 WHERE p.id=v_voucher.package_id AND p.organization_id=v_org.id AND p.is_active=true;
 IF NOT FOUND THEN
  RETURN jsonb_build_object('ok',false,'error','This voucher package is no longer available.');
 END IF;

 INSERT INTO public.wifi_customers(organization_id,mac_address,status)
 VALUES(v_org.id,v_mac,'active')
 ON CONFLICT(organization_id,mac_address) WHERE mac_address IS NOT NULL
 DO UPDATE SET status='active',updated_at=now()
 RETURNING id INTO v_customer_id;

 v_username:='EW'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,16));
 -- Connected-time validity starts only after the router confirms the first activation.
 v_expires_at:=CASE
  WHEN v_package.session_mode='wall_clock' THEN now()+make_interval(secs=>v_package.duration_seconds)
  ELSE NULL END;

 INSERT INTO public.access_sessions(organization_id,customer_id,package_id,device_id,username,
  session_status,remaining_seconds,expires_at,mac_address)
 VALUES(v_org.id,v_customer_id,v_package.id,v_device_id,v_username,'queued',
  v_package.duration_seconds,v_expires_at,v_mac)
 RETURNING id INTO v_session_id;

 UPDATE public.vouchers SET status='redeemed',redeemed_by_customer_id=v_customer_id,redeemed_at=now()
 WHERE id=v_voucher.id AND status='unused';
 IF NOT FOUND THEN
  RETURN jsonb_build_object('ok',false,'error','Voucher has already been used.');
 END IF;

 INSERT INTO public.router_events(organization_id,device_id,session_id,event_type,event_payload)
 VALUES(v_org.id,v_device_id,v_session_id,'voucher_redemption_requested',
  jsonb_build_object('username',v_username,'password',v_username,'mac_address',v_mac::text,
   'duration_seconds',v_package.duration_seconds,'validity_seconds',v_package.validity_seconds,
   'valid_until',v_expires_at,'session_mode',v_package.session_mode,
   'data_limit_bytes',v_package.data_limit_bytes,'speed_down_kbps',v_package.speed_down_kbps,
   'speed_up_kbps',v_package.speed_up_kbps,'max_devices',v_package.max_devices,'package_name',v_package.name));

 RETURN jsonb_build_object('ok',true,'session_id',v_session_id,'status','queued',
  'username',v_username,'password',v_username,'valid_until',v_expires_at,
  'message','Voucher accepted. Connecting you to the Wi-Fi network now.');
END;
$function$;

CREATE OR REPLACE FUNCTION private.complete_router_event(
 p_token_hash text, p_event_id uuid, p_success boolean,
 p_result_payload jsonb DEFAULT '{}'::jsonb, p_error text DEFAULT NULL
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
 v_active boolean;
BEGIN
 SELECT c.device_id INTO v_device_id FROM private.router_device_credentials c
 WHERE c.token_hash=p_token_hash AND c.revoked_at IS NULL AND c.expires_at>now()
 ORDER BY c.created_at DESC LIMIT 1;
 IF v_device_id IS NULL THEN
  RAISE EXCEPTION 'Router credential is invalid or expired' USING errcode='28000';
 END IF;
 PERFORM private.authenticate_router_device(p_token_hash);
 v_active:=private.router_subscription_is_active(v_device_id);

 UPDATE public.router_events e SET
  processing_status=CASE WHEN p_success THEN 'processed' WHEN e.attempt_count>=5 THEN 'failed' ELSE 'pending' END,
  processed_at=CASE WHEN p_success OR e.attempt_count>=5 THEN now() ELSE NULL END,
  claimed_at=NULL,
  last_error=CASE WHEN p_success THEN NULL ELSE left(coalesce(p_error,'Router failed to apply event'),1000) END,
  result_payload=coalesce(p_result_payload,'{}'::jsonb)
 WHERE e.id=p_event_id AND e.device_id=v_device_id AND e.processing_status='processing'
  AND (v_active OR e.event_type='session_expiry_requested')
 RETURNING e.attempt_count,e.event_type,e.session_id INTO v_attempts,v_type,v_session;
 IF NOT FOUND THEN RETURN false; END IF;

 IF v_session IS NOT NULL AND p_success AND v_type='voucher_redemption_requested' THEN
  UPDATE public.access_sessions s
  SET session_status='active',
      connected_at=coalesce(s.connected_at,now()),
      last_accounted_at=now(),
      expires_at=coalesce(s.expires_at,
        CASE WHEN p.validity_seconds IS NOT NULL
          THEN coalesce(s.connected_at,now()) + make_interval(secs=>p.validity_seconds)
          ELSE NULL END),
      updated_at=now()
  FROM public.wifi_packages p
  WHERE s.id=v_session AND s.device_id=v_device_id AND s.session_status='queued'
    AND p.id=s.package_id;
 ELSIF v_session IS NOT NULL AND p_success AND v_type='session_expiry_requested' THEN
  UPDATE public.access_sessions SET session_status='blocked',remaining_seconds=0,
   disconnected_at=coalesce(disconnected_at,now()),updated_at=now()
  WHERE id=v_session AND device_id=v_device_id AND session_status IN ('queued','active','paused');
 ELSIF v_session IS NOT NULL AND NOT p_success AND v_attempts>=5 THEN
  UPDATE public.access_sessions SET session_status='blocked',disconnected_at=now(),updated_at=now()
  WHERE id=v_session AND device_id=v_device_id AND session_status='queued';
 END IF;
 RETURN true;
END;
$function$;
