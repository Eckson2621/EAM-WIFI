-- Public captive-portal voucher requests with owner-only inbox.
create table if not exists public.voucher_request_rate_limits (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 phone text not null, attempts integer not null default 0 check(attempts>=0),
 window_started_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 primary key(organization_id,phone)
);
alter table public.voucher_request_rate_limits enable row level security;
alter table public.voucher_request_rate_limits force row level security;
revoke all on public.voucher_request_rate_limits from public,anon,authenticated;
create index if not exists payment_requests_org_created_idx on public.payment_requests(organization_id,created_at desc);

create or replace function private.submit_public_voucher_request(p_slug text,p_package_id uuid,p_phone text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_org public.organizations%rowtype; v_package public.wifi_packages%rowtype;
 v_customer_id uuid; v_request_id uuid; v_phone text:=regexp_replace(coalesce(p_phone,''),'[^0-9+]','','g'); v_attempts integer;
begin
 if coalesce(p_slug,'') !~ '^[a-z0-9-]{3,80}$' then return jsonb_build_object('ok',false,'error','Eneo la Wi-Fi si sahihi.'); end if;
 if length(v_phone)<9 or length(v_phone)>16 or v_phone !~ '^\+?[0-9]+$' then return jsonb_build_object('ok',false,'error','Weka namba sahihi ya simu.'); end if;
 select o.* into v_org from public.organizations o join public.platform_subscriptions s on s.organization_id=o.id
 where o.slug=p_slug and o.status='active' and s.status='active' and s.expires_at>now() limit 1;
 if not found then return jsonb_build_object('ok',false,'error','Huduma hii ya Wi-Fi haipatikani kwa sasa.'); end if;
 select p.* into v_package from public.wifi_packages p where p.id=p_package_id and p.organization_id=v_org.id and p.is_active=true;
 if not found then return jsonb_build_object('ok',false,'error','Kifurushi ulichochagua hakipatikani.'); end if;
 insert into public.voucher_request_rate_limits(organization_id,phone,attempts,window_started_at) values(v_org.id,v_phone,1,now())
 on conflict(organization_id,phone) do update set
 attempts=case when public.voucher_request_rate_limits.window_started_at<now()-interval '10 minutes' then 1 else public.voucher_request_rate_limits.attempts+1 end,
 window_started_at=case when public.voucher_request_rate_limits.window_started_at<now()-interval '10 minutes' then now() else public.voucher_request_rate_limits.window_started_at end,
 updated_at=now() returning attempts into v_attempts;
 if v_attempts>3 then return jsonb_build_object('ok',false,'error','Umeomba mara nyingi. Subiri dakika 10 kisha ujaribu tena.'); end if;
 insert into public.wifi_customers(organization_id,phone,full_name,status) values(v_org.id,v_phone,'Mteja wa Wi-Fi','active')
 on conflict(organization_id,phone) where phone is not null do update set status='active',updated_at=now() returning id into v_customer_id;
 insert into public.payment_requests(organization_id,customer_id,package_id,amount_tzs,payment_method,payment_phone,status)
 values(v_org.id,v_customer_id,v_package.id,v_package.price_tzs,'manual_mobile_money',v_phone,'pending') returning id into v_request_id;
 return jsonb_build_object('ok',true,'request_id',v_request_id,'status','pending','message','Ombi lako limepokelewa. Msimamizi atakutumia vocha baada ya kuthibitisha malipo.');
end $$;

create or replace function private.list_customer_voucher_requests(p_organization_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $$
begin
 if auth.uid() is null or not public.is_org_admin(p_organization_id) then raise exception 'Business administrator permission required' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'phone',r.payment_phone,'package_name',p.name,'amount_tzs',r.amount_tzs,'status',r.status,'created_at',r.created_at) order by r.created_at desc)
 from public.payment_requests r join public.wifi_packages p on p.id=r.package_id
 where r.organization_id=p_organization_id and r.payment_method='manual_mobile_money' and r.created_at>now()-interval '30 days'),'[]'::jsonb);
end $$;

create or replace function private.update_customer_voucher_request(p_organization_id uuid,p_request_id uuid,p_status text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_count integer;
begin
 if auth.uid() is null or not public.is_org_admin(p_organization_id) then raise exception 'Business administrator permission required' using errcode='42501'; end if;
 if p_status not in ('approved','rejected') then raise exception 'Invalid request status' using errcode='22023'; end if;
 update public.payment_requests set status=p_status,reviewed_by=auth.uid(),reviewed_at=now(),updated_at=now()
 where id=p_request_id and organization_id=p_organization_id and payment_method='manual_mobile_money' and status='pending';
 get diagnostics v_count=row_count;
 if v_count=0 then return jsonb_build_object('ok',false,'error','Ombi halipo au limeshashughulikiwa.'); end if;
 return jsonb_build_object('ok',true,'status',p_status);
end $$;

create or replace function public.submit_public_voucher_request(p_slug text,p_package_id uuid,p_phone text)
returns jsonb language sql security invoker set search_path='' as $$ select private.submit_public_voucher_request(p_slug,p_package_id,p_phone); $$;
create or replace function public.list_customer_voucher_requests(p_organization_id uuid)
returns jsonb language sql security invoker set search_path='' as $$ select private.list_customer_voucher_requests(p_organization_id); $$;
create or replace function public.update_customer_voucher_request(p_organization_id uuid,p_request_id uuid,p_status text)
returns jsonb language sql security invoker set search_path='' as $$ select private.update_customer_voucher_request(p_organization_id,p_request_id,p_status); $$;
revoke all on function private.submit_public_voucher_request(text,uuid,text) from public,anon,authenticated;
revoke all on function private.list_customer_voucher_requests(uuid) from public,anon,authenticated;
revoke all on function private.update_customer_voucher_request(uuid,uuid,text) from public,anon,authenticated;
grant execute on function private.submit_public_voucher_request(text,uuid,text) to anon,authenticated;
grant execute on function private.list_customer_voucher_requests(uuid) to authenticated;
grant execute on function private.update_customer_voucher_request(uuid,uuid,text) to authenticated;
revoke all on function public.submit_public_voucher_request(text,uuid,text) from public;
revoke all on function public.list_customer_voucher_requests(uuid) from public;
revoke all on function public.update_customer_voucher_request(uuid,uuid,text) from public;
grant execute on function public.submit_public_voucher_request(text,uuid,text) to anon,authenticated;
grant execute on function public.list_customer_voucher_requests(uuid) to authenticated;
grant execute on function public.update_customer_voucher_request(uuid,uuid,text) to authenticated;
