-- Super Admin view of all authenticated accounts, including users without businesses.
CREATE OR REPLACE FUNCTION private.platform_admin_registered_users()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_platform_admin() THEN
    RAISE EXCEPTION 'Platform administrator access required' USING errcode='42501';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'user_id',u.id,'email',u.email,'phone',u.phone,
    'display_name',coalesce(nullif(up.display_name,''),u.raw_user_meta_data->>'full_name',u.raw_user_meta_data->>'name'),
    'profile_phone',up.phone,'created_at',u.created_at,'last_sign_in_at',u.last_sign_in_at,
    'has_profile',up.user_id IS NOT NULL,'business_count',coalesce(m.business_count,0),
    'business_names',coalesce(m.business_names,'[]'::jsonb)
  ) ORDER BY u.created_at DESC),'[]'::jsonb)
  INTO result
  FROM auth.users u
  LEFT JOIN public.user_profiles up ON up.user_id=u.id
  LEFT JOIN LATERAL (
    SELECT count(*)::integer business_count,
      coalesce(jsonb_agg(jsonb_build_object('name',o.name,'status',o.status) ORDER BY o.created_at DESC),'[]'::jsonb) business_names
    FROM public.organization_members om
    JOIN public.organizations o ON o.id=om.organization_id
    WHERE om.user_id=u.id
  ) m ON true;
  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.platform_admin_registered_users()
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO ''
AS $function$ SELECT private.platform_admin_registered_users(); $function$;

REVOKE ALL ON FUNCTION private.platform_admin_registered_users() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.platform_admin_registered_users() TO authenticated;
REVOKE ALL ON FUNCTION public.platform_admin_registered_users() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.platform_admin_registered_users() TO authenticated;
