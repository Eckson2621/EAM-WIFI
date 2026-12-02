-- Update the per-router billing contact without rewriting historical migrations.
-- Airtel Lipa number supplied by the EAM VENTURES owner: 653740570.

DO $migration$
DECLARE
  v_definition text;
  v_updated text;
BEGIN
  SELECT pg_get_functiondef(
    'public.create_additional_router(uuid,text,text,text,text,text,text)'::regprocedure
  ) INTO v_definition;
  v_updated := replace(v_definition, '0613794448', '653740570');
  IF v_updated = v_definition THEN
    RAISE EXCEPTION 'Expected legacy payment contact was not found in public.create_additional_router';
  END IF;
  EXECUTE v_updated;

  SELECT pg_get_functiondef(
    'private.authenticate_router_device(text)'::regprocedure
  ) INTO v_definition;
  v_updated := replace(v_definition, '0613794448', '653740570');
  IF v_updated = v_definition THEN
    RAISE EXCEPTION 'Expected legacy payment contact was not found in private.authenticate_router_device';
  END IF;
  EXECUTE v_updated;
END
$migration$;
