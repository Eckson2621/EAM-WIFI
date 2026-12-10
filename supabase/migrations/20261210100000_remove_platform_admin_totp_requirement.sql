-- Super Admin remains protected by the explicit private.platform_admins allow-list.
-- A valid authenticated session is sufficient; EAM-WIFI does not require TOTP/AAL2.
CREATE OR REPLACE FUNCTION private.is_platform_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM private.platform_admins pa
      WHERE pa.user_id = (SELECT auth.uid())
        AND pa.is_active = true
    );
$function$;

REVOKE ALL ON FUNCTION private.is_platform_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_platform_admin() TO authenticated;
