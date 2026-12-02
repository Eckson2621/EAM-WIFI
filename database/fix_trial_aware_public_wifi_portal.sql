-- Make the public captive portal honor the same paid-or-five-minute-trial
-- subscription rule used by router authentication and voucher redemption.
-- Apply after database/router_trial_7500_billing.sql.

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
    'router_ready', (
      d.vendor = 'mikrotik'
      AND d.connection_status = 'online'
      AND d.last_seen_at > now() - interval '2 minutes'
      AND private.router_subscription_is_active(d.id)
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
  JOIN public.network_devices d
    ON d.site_id = hs.id AND d.organization_id = hs.organization_id
  JOIN public.router_subscriptions rs
    ON rs.device_id = d.id
   AND private.router_subscription_is_active(d.id)
  JOIN public.organizations o ON o.id = hs.organization_id
  LEFT JOIN public.organization_settings os ON os.organization_id = o.id
  WHERE hs.slug = p_slug
    AND hs.status = 'active'
    AND o.status = 'active'
    AND d.vendor = 'mikrotik'
    AND d.connection_status = 'online'
    AND d.last_seen_at > now() - interval '2 minutes'
  ORDER BY d.created_at
  LIMIT 1;
$function$;
