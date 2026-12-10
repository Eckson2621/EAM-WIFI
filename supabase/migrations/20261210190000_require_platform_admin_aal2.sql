-- Restore mandatory TOTP assurance for the EAM-WIFI platform administrator.
-- Business users continue to use their normal authenticated sessions.
CREATE OR REPLACE FUNCTION private.is_platform_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT auth.uid() IS NOT NULL
    AND (SELECT auth.jwt() ->> 'aal') = 'aal2'
    AND EXISTS (
      SELECT 1
      FROM private.platform_admins pa
      WHERE pa.user_id = (SELECT auth.uid())
        AND pa.is_active = true
    );
$function$;

REVOKE ALL ON FUNCTION private.is_platform_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_platform_admin() TO authenticated;
