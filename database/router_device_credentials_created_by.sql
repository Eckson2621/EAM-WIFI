-- EAM-WIFI: align router credential schema with pairing RPC.
-- The pairing RPC records the authenticated owner/admin who created each credential.
-- Keep nullable so existing credentials and deleted auth users remain valid.
ALTER TABLE private.router_device_credentials
  ADD COLUMN IF NOT EXISTS created_by uuid
  REFERENCES auth.users(id) ON DELETE SET NULL;

COMMENT ON COLUMN private.router_device_credentials.created_by
  IS 'Authenticated owner/admin who initiated router credential pairing.';
