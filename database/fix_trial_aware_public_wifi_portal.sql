-- Keep the public captive portal informative even when a router is offline.
-- Voucher activation remains guarded by private.redeem_wifi_voucher.
-- Apply after database/router_trial_7500_billing.sql and
-- database/isolate_public_portal_definer_rpcs.sql.

CREATE OR REPLACE FUNCTION private.public_wifi_portal(p_slug text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'ok', true,
    'organization_id', o.id,
    'site_id', hs.id,
    'device_id', d.id,
    'site_slug', hs.slug,
    'business_name', o.name,
    'site_name', hs.name,
    'contact_phone', o.contact_phone,
    'payment_phone', coalesce(os.payment_phone, o.contact_phone),
    'payment_instructions', os.payment_instructions,
    'router_ready', coalesce(
      d.vendor = 'mikrotik'
      AND d.connection_status = 'online'
      AND d.last_seen_at > now() - interval '2 minutes'
      AND private.router_subscription_is_active(d.id),
      false
    ),
    'packages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id,
        'name', p.name,
        'description', p.description,
        'price_tzs', p.price_tzs,
        'duration_seconds', p.duration_seconds,
        'validity_seconds', p.validity_seconds,
        'data_limit_bytes', p.data_limit_bytes,
        'speed_down_kbps', p.speed_down_kbps,
        'speed_up_kbps', p.speed_up_kbps,
        'max_devices', p.max_devices,
        'session_mode', p.session_mode
      ) ORDER BY p.display_order, p.created_at)
      FROM public.wifi_packages p
      WHERE p.organization_id = o.id AND p.is_active = true
    ), '[]'::jsonb)
  )
  FROM public.hotspot_sites hs
  JOIN public.organizations o ON o.id = hs.organization_id
  LEFT JOIN LATERAL (
    SELECT nd.id, nd.vendor, nd.connection_status, nd.last_seen_at
    FROM public.network_devices nd
    WHERE nd.site_id = hs.id
      AND nd.organization_id = hs.organization_id
    ORDER BY (
      nd.vendor = 'mikrotik'
      AND nd.connection_status = 'online'
      AND nd.last_seen_at > now() - interval '2 minutes'
      AND private.router_subscription_is_active(nd.id)
    ) DESC, nd.created_at
    LIMIT 1
  ) d ON true
  LEFT JOIN public.organization_settings os ON os.organization_id = o.id
  WHERE hs.slug = p_slug
    AND hs.status = 'active'
    AND o.status = 'active'
  LIMIT 1;
$function$;
