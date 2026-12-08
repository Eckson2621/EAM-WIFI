-- EAM-WIFI: one 14-day router trial per business, granted by Super Admin only.
-- A business can never obtain additional free trials by adding more routers.

alter table public.router_subscriptions
  add column if not exists trial_granted_by uuid references auth.users(id) on delete set null;

create unique index if not exists router_subscriptions_one_trial_per_org_idx
  on public.router_subscriptions (organization_id)
  where trial_started_at is not null;

create or replace function private.platform_admin_grant_router_trial(p_device_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_org uuid;
  v_sub public.router_subscriptions%rowtype;
  v_started timestamptz;
  v_expires timestamptz;
begin
  if auth.uid() is null or not private.is_platform_admin() then
    raise exception 'Platform administrator permission required' using errcode='42501';
  end if;

  select d.organization_id into v_org
  from public.network_devices d
  where d.id = p_device_id
  for update;

  if not found then
    raise exception 'Router not found' using errcode='P0002';
  end if;

  perform 1
  from public.organizations o
  where o.id = v_org and o.status = 'active'
  for update;

  if not found then
    raise exception 'Business registration must be approved before granting a router trial' using errcode='23514';
  end if;

  -- Locking the organization row serializes trial grants for all its routers.
  if exists (
    select 1 from public.router_subscriptions rs
    where rs.organization_id = v_org and rs.trial_started_at is not null
  ) then
    raise exception 'This business has already used its one 14-day router trial' using errcode='23505';
  end if;

  insert into public.router_subscriptions(device_id, organization_id, status, monthly_price_tzs)
  values (p_device_id, v_org, 'pending', 7500)
  on conflict (device_id) do nothing;

  select * into v_sub
  from public.router_subscriptions rs
  where rs.device_id = p_device_id
  for update;

  if v_sub.trial_started_at is not null then
    raise exception 'This router has already received its trial' using errcode='23505';
  end if;

  if v_sub.status <> 'pending'
     or v_sub.started_at is not null
     or v_sub.expires_at is not null
     or v_sub.payment_method is not null then
    raise exception 'A 14-day trial can only be granted to a new, unpaid router' using errcode='23514';
  end if;

  v_started := now();
  v_expires := v_started + interval '14 days';

  update public.router_subscriptions
  set trial_started_at = v_started,
      trial_expires_at = v_expires,
      trial_granted_by = auth.uid(),
      updated_at = now()
  where device_id = p_device_id;

  return jsonb_build_object(
    'ok', true,
    'device_id', p_device_id,
    'organization_id', v_org,
    'status', 'trial',
    'trial_started_at', v_started,
    'trial_expires_at', v_expires,
    'trial_days', 14,
    'message', 'One 14-day router trial granted for this business.'
  );
exception
  when unique_violation then
    raise exception 'This business has already used its one 14-day router trial' using errcode='23505';
end;
$function$;

revoke all on function private.platform_admin_grant_router_trial(uuid) from public, anon;
grant execute on function private.platform_admin_grant_router_trial(uuid) to authenticated;

create or replace function public.platform_admin_grant_router_trial(p_device_id uuid)
returns jsonb
language sql
set search_path = ''
as $function$
  select private.platform_admin_grant_router_trial($1);
$function$;

revoke all on function public.platform_admin_grant_router_trial(uuid) from public, anon;
grant execute on function public.platform_admin_grant_router_trial(uuid) to authenticated;

-- Router pairing must not silently start a five-minute free trial.
-- Super Admin explicitly grants the one 14-day trial instead.
create or replace function private.authenticate_router_device(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row record;
  v_sub public.router_subscriptions%rowtype;
  v_allowed boolean;
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return null;
  end if;

  select c.id as credential_id, c.organization_id, c.device_id, d.name, d.model
  into v_row
  from private.router_device_credentials c
  join public.network_devices d on d.id = c.device_id
  where c.token_hash = p_token_hash
    and c.revoked_at is null
    and c.expires_at > now()
  order by c.created_at desc
  limit 1;

  if not found then
    return null;
  end if;

  insert into public.router_subscriptions(device_id, organization_id, status, monthly_price_tzs)
  values (v_row.device_id, v_row.organization_id, 'pending', 7500)
  on conflict (device_id) do nothing;

  select * into v_sub
  from public.router_subscriptions
  where device_id = v_row.device_id
  for update;

  v_allowed :=
    (v_sub.status = 'active' and v_sub.expires_at > now())
    or (v_sub.status <> 'active' and v_sub.trial_expires_at > now());

  update private.router_device_credentials
  set last_seen_at = now(), expires_at = now() + interval '365 days'
  where id = v_row.credential_id;

  -- Connection status reports physical reachability; subscription entitlement
  -- is reported separately and enforced by router_subscription_is_active().
  update public.network_devices
  set connection_status = 'online', last_seen_at = now(), updated_at = now()
  where id = v_row.device_id;

  return jsonb_build_object(
    'ok', true,
    'subscription_active', v_allowed,
    'subscription_status',
      case
        when v_sub.status = 'active' and v_sub.expires_at > now() then 'active'
        when v_sub.trial_expires_at > now() then 'trial'
        when v_sub.trial_started_at is not null then 'trial_expired'
        else 'awaiting_super_admin_trial'
      end,
    'trial_started_at', v_sub.trial_started_at,
    'trial_expires_at', v_sub.trial_expires_at,
    'amount_due_tzs', 7500,
    'payment_phone', '0613794448',
    'device_id', v_row.device_id,
    'organization_id', v_row.organization_id,
    'device_name', v_row.name,
    'model', v_row.model,
    'server_time', now(),
    'credential_expires_at', now() + interval '365 days'
  );
end;
$function$;

-- Voucher sales remain available during the one approved router trial.
create or replace function public.issue_paid_wifi_voucher_for_router(
  p_organization_id uuid,
  p_device_id uuid,
  p_package_id uuid,
  p_amount_paid bigint,
  p_payment_method text,
  p_customer_phone text default null,
  p_payment_reference text default null
)
returns jsonb
language plpgsql
set search_path = ''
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
  if not exists(select 1 from public.organizations where id=p_organization_id and status='active') then
    raise exception 'Business is not active' using errcode='23514';
  end if;
  if not exists(
    select 1
    from public.network_devices d
    join public.router_subscriptions rs on rs.device_id=d.id
    where d.id=p_device_id
      and d.organization_id=p_organization_id
      and (
        (rs.status='active' and rs.expires_at>now())
        or (rs.status<>'active' and rs.trial_expires_at>now())
      )
  ) then
    raise exception 'Router has no active subscription or approved 14-day trial. Monthly fee is TSh 7,500.' using errcode='23514';
  end if;

  select * into v_package
  from public.wifi_packages
  where id=p_package_id and organization_id=p_organization_id and is_active=true
  for share;

  if not found then raise exception 'Active package not found' using errcode='22023'; end if;
  if p_amount_paid is distinct from v_package.price_tzs then raise exception 'Amount paid must match package price' using errcode='23514'; end if;
  if p_customer_phone is not null and length(trim(p_customer_phone))>30 then raise exception 'Customer phone is too long' using errcode='22023'; end if;
  if p_payment_reference is not null and length(trim(p_payment_reference))>120 then raise exception 'Payment reference is too long' using errcode='22023'; end if;

  for v_attempt in 1..10 loop
    v_code := 'EW' || upper(substr(replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-',''),1,24));
    v_hash := md5(v_code);
    insert into public.vouchers(organization_id,device_id,package_id,code_hash,code_hint,status,created_by)
    values(p_organization_id,p_device_id,p_package_id,v_hash,right(v_code,4),'unused',v_user_id)
    on conflict(code_hash) do nothing
    returning id into v_voucher_id;
    if v_voucher_id is not null then exit; end if;
  end loop;

  if v_voucher_id is null then raise exception 'Could not generate unique voucher code'; end if;

  insert into public.voucher_sales(organization_id,device_id,voucher_id,package_id,customer_phone,amount_paid,payment_method,payment_reference,confirmed_by)
  values(p_organization_id,p_device_id,v_voucher_id,p_package_id,nullif(trim(p_customer_phone),''),p_amount_paid,p_payment_method,
    nullif(trim(p_payment_reference),''),v_user_id)
  returning id into v_sale_id;

  return jsonb_build_object(
    'sale_id',v_sale_id,'voucher_id',v_voucher_id,'device_id',p_device_id,'code',v_code,
    'package_name',v_package.name,'amount_paid',p_amount_paid,'payment_method',p_payment_method,'status','unused'
  );
end;
$function$;

-- New routers wait for Super Admin approval; the trial is not automatic.
create or replace function public.create_additional_router(
  p_organization_id uuid,
  p_site_name text,
  p_site_address text,
  p_router_name text,
  p_router_vendor text,
  p_router_model text,
  p_integration_type text
)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  v_site_id uuid;
  v_device_id uuid;
  v_slug text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if not exists(
    select 1 from public.organization_members m
    where m.organization_id=p_organization_id
      and m.user_id=auth.uid()
      and m.status='active'
      and m.role in ('owner','admin')
  ) then
    raise exception 'Business owner or administrator permission required' using errcode='42501';
  end if;
  if not exists(select 1 from public.organizations o where o.id=p_organization_id and o.status='active') then
    raise exception 'Business registration must be approved before adding a router' using errcode='23514';
  end if;
  if length(trim(coalesce(p_site_name,'')))<2 or length(trim(coalesce(p_router_name,'')))<2 then
    raise exception 'Site and router names are required' using errcode='22023';
  end if;
  if p_router_vendor not in ('mikrotik','ubiquiti','tp_link','huawei','other') then raise exception 'Unsupported router vendor' using errcode='22023'; end if;
  if p_integration_type not in ('mikrotik_hotspot','routeros_api','manual','other') then raise exception 'Unsupported integration type' using errcode='22023'; end if;

  insert into public.hotspot_sites(organization_id,name,address,status)
  values(p_organization_id,trim(p_site_name),nullif(trim(coalesce(p_site_address,'')),''),'active')
  returning id into v_site_id;

  insert into public.network_devices(organization_id,site_id,name,vendor,model,integration_type,connection_status,config)
  values(p_organization_id,v_site_id,trim(p_router_name),p_router_vendor,nullif(trim(coalesce(p_router_model,'')), ''),
    p_integration_type,'not_configured',jsonb_build_object('setup_state','awaiting_secure_pairing','credentials_provisioned',false))
  returning id into v_device_id;

  insert into public.router_subscriptions(device_id,organization_id,status,monthly_price_tzs)
  values(v_device_id,p_organization_id,'pending',7500)
  on conflict(device_id) do nothing;

  select slug into v_slug from public.hotspot_sites where id=v_site_id;

  return jsonb_build_object(
    'site_id',v_site_id,'device_id',v_device_id,'site_slug',v_slug,
    'subscription_status','trial_pending_super_admin_approval',
    'trial_days',14,
    'trial_requires_super_admin_approval',true,
    'monthly_price_tzs',7500,
    'payment_phone','0613794448'
  );
end;
$function$;
