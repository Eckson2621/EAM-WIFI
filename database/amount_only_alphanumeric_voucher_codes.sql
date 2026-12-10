-- Source copy of the applied migration: amount_only_alphanumeric_voucher_codes.
-- Standardizes generated codes to EW + 24 uppercase alphanumeric characters, no separators.
-- A-F are translated to G-L to guarantee letters and digits in the output alphabet.

create or replace function public.generate_wifi_vouchers(
  p_organization_id uuid, p_package_id uuid, p_quantity integer
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_code text;
  v_hash text;
  v_id uuid;
  v_codes jsonb := '[]'::jsonb;
  v_inserted integer;
  v_attempt integer;
  v_i integer;
begin
  if v_user_id is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  if p_quantity is null or p_quantity < 1 or p_quantity > 500 then raise exception 'Quantity must be between 1 and 500' using errcode = '22023'; end if;
  if not public.is_org_admin(p_organization_id) then raise exception 'Organization administrator permission required' using errcode = '42501'; end if;
  if not exists (select 1 from public.organizations o where o.id = p_organization_id and o.status = 'active') then raise exception 'Organization is not active' using errcode = '23514'; end if;
  if not exists (select 1 from public.wifi_packages p where p.id = p_package_id and p.organization_id = p_organization_id and p.is_active = true) then raise exception 'Active package not found in this organization' using errcode = '23503'; end if;
  for v_i in 1..p_quantity loop
    v_inserted := 0;
    for v_attempt in 1..10 loop
      v_code := 'EW' || translate(substr(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 1, 24), 'ABCDEF', 'GHIJKL');
      v_hash := md5(v_code);
      insert into public.vouchers (organization_id, package_id, code_hash, code_hint, status, created_by)
      values (p_organization_id, p_package_id, v_hash, right(v_code, 4), 'unused', v_user_id)
      on conflict (code_hash) do nothing returning id into v_id;
      if v_id is not null then
        v_codes := v_codes || jsonb_build_array(jsonb_build_object('id', v_id, 'code', v_code, 'hint', right(v_code, 4)));
        v_inserted := 1; v_id := null; exit;
      end if;
    end loop;
    if v_inserted = 0 then raise exception 'Could not generate a unique voucher code; retry the batch'; end if;
  end loop;
  return jsonb_build_object('organization_id', p_organization_id, 'package_id', p_package_id, 'generated_count', p_quantity, 'codes', v_codes, 'warning', 'Save or print these codes now. Plaintext codes are not stored and cannot be retrieved later.');
end;
$function$;

create or replace function public.issue_paid_wifi_voucher_for_router(
  p_organization_id uuid, p_device_id uuid, p_package_id uuid, p_amount_paid bigint,
  p_payment_method text, p_customer_phone text default null, p_payment_reference text default null
)
returns jsonb language plpgsql security invoker set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_package public.wifi_packages%rowtype;
  v_code text;
  v_hash text;
  v_voucher_id uuid;
  v_sale_id uuid;
  v_attempt integer;
begin
  if v_user_id is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if not public.is_org_admin(p_organization_id) then raise exception 'Organization administrator permission required' using errcode='42501'; end if;
  if p_payment_method not in ('cash','mobile_money','bank_transfer','other') then raise exception 'Unsupported payment method' using errcode='22023'; end if;
  if not exists(select 1 from public.organizations where id=p_organization_id and status='active') then raise exception 'Business is not active' using errcode='23514'; end if;
  if not exists(
    select 1 from public.network_devices d
    join public.router_subscriptions rs on rs.device_id=d.id
    where d.id=p_device_id and d.organization_id=p_organization_id
      and ((rs.status='active' and rs.expires_at>now()) or (rs.status<>'active' and rs.trial_expires_at>now()))
  ) then raise exception 'Router has no active subscription or approved 14-day trial. Monthly fee is TSh 7,500.' using errcode='23514'; end if;
  select * into v_package from public.wifi_packages
  where id=p_package_id and organization_id=p_organization_id and is_active=true for share;
  if not found then raise exception 'Active package not found' using errcode='22023'; end if;
  if p_amount_paid is distinct from v_package.price_tzs then raise exception 'Amount paid must match package price' using errcode='23514'; end if;
  if p_customer_phone is not null and length(trim(p_customer_phone))>30 then raise exception 'Customer phone is too long' using errcode='22023'; end if;
  if p_payment_reference is not null and length(trim(p_payment_reference))>120 then raise exception 'Payment reference is too long' using errcode='22023'; end if;
  for v_attempt in 1..10 loop
    v_code := 'EW' || translate(substr(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 1, 24), 'ABCDEF', 'GHIJKL');
    v_hash := md5(v_code);
    insert into public.vouchers(organization_id,device_id,package_id,code_hash,code_hint,status,created_by)
    values(p_organization_id,p_device_id,p_package_id,v_hash,right(v_code,4),'unused',v_user_id)
    on conflict(code_hash) do nothing returning id into v_voucher_id;
    if v_voucher_id is not null then exit; end if;
  end loop;
  if v_voucher_id is null then raise exception 'Could not generate unique voucher code'; end if;
  insert into public.voucher_sales(organization_id,device_id,voucher_id,package_id,customer_phone,amount_paid,payment_method,payment_reference,confirmed_by)
  values(p_organization_id,p_device_id,v_voucher_id,p_package_id,nullif(trim(p_customer_phone),''),p_amount_paid,p_payment_method,nullif(trim(p_payment_reference),''),v_user_id)
  returning id into v_sale_id;
  return jsonb_build_object('sale_id',v_sale_id,'voucher_id',v_voucher_id,'device_id',p_device_id,'code',v_code,'package_name',v_package.name,'amount_paid',p_amount_paid,'payment_method',p_payment_method,'status','unused');
end;
$function$;
