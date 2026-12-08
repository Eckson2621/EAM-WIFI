-- EAM-WIFI approved package catalogue and dual-expiry policy.
-- Connected-time quota is consumed only while authenticated on the hotspot.
-- validity_seconds is the hard calendar deadline from first voucher redemption.
-- Every voucher is limited to one device; RouterOS enforces the MAC binding.
-- This seed is scoped to the existing EAM VENTURES organization and is idempotent.

with target_org as (
  select id from public.organizations
  where slug = 'eam-ventures-22b88e44' and status = 'active'
),
catalog(name, description, price_tzs, duration_seconds, validity_seconds, display_order) as (
  values
    ('Saa 2', 'Saa 2 za matumizi halisi; mwisho wa siku 20 tangu matumizi ya kwanza.', 200::bigint, 7200, 1728000, 1),
    ('Saa 3', 'Saa 3 za matumizi halisi; mwisho wa siku 20 tangu matumizi ya kwanza.', 300::bigint, 10800, 1728000, 2),
    ('Saa 6', 'Saa 6 za matumizi halisi; mwisho wa siku 20 tangu matumizi ya kwanza.', 500::bigint, 21600, 1728000, 3),
    ('Saa 10', 'Saa 10 za matumizi halisi; mwisho wa siku 20 tangu matumizi ya kwanza.', 800::bigint, 36000, 1728000, 4),
    ('Saa 24', 'Saa 24 za matumizi halisi; mwisho wa siku 20 tangu matumizi ya kwanza.', 1000::bigint, 86400, 1728000, 5),
    ('Wiki moja', 'Wiki moja; mwisho wa siku 7 tangu matumizi ya kwanza.', 5000::bigint, 604800, 604800, 6),
    ('Wiki tatu', 'Wiki tatu; mwisho wa siku 21 tangu matumizi ya kwanza.', 10000::bigint, 1814400, 1814400, 7),
    ('Mwezi mmoja', 'Mwezi mmoja wa siku 30 tangu matumizi ya kwanza.', 15000::bigint, 2592000, 2592000, 8)
)
insert into public.wifi_packages (
  organization_id, name, description, price_tzs, duration_seconds,
  validity_seconds, max_devices, session_mode, is_active, display_order
)
select o.id, c.name, c.description, c.price_tzs, c.duration_seconds,
       c.validity_seconds, 1, 'connected_time', true, c.display_order
from target_org o
cross join catalog c
where not exists (
  select 1 from public.wifi_packages p
  where p.organization_id = o.id
    and p.price_tzs = c.price_tzs
    and p.duration_seconds = c.duration_seconds
);

-- Make an existing matching package conform to the approved deadline and device cap.
update public.wifi_packages p
set validity_seconds = c.validity_seconds,
    max_devices = 1,
    session_mode = 'connected_time',
    is_active = true,
    name = c.name,
    description = c.description,
    display_order = c.display_order,
    updated_at = now()
from catalog c
where p.organization_id = (select id from public.organizations where slug = 'eam-ventures-22b88e44')
  and p.price_tzs = c.price_tzs
  and p.duration_seconds = c.duration_seconds;
