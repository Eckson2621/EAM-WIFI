-- Preserve the same organization-admin write permissions while avoiding a duplicate SELECT policy.
drop policy if exists "admins manage network devices" on public.network_devices;
create policy "admins insert network devices"
on public.network_devices for insert to authenticated
with check (public.is_org_admin(organization_id));
create policy "admins update network devices"
on public.network_devices for update to authenticated
using (public.is_org_admin(organization_id))
with check (public.is_org_admin(organization_id));
create policy "admins delete network devices"
on public.network_devices for delete to authenticated
using (public.is_org_admin(organization_id));
