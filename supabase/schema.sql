-- Gurgaon Rent — database schema for Supabase (free tier).
-- Run this whole file once in Supabase → SQL Editor → New query → Run.
--
-- Design:
--   * The browser NEVER touches the table directly. Anonymous users can only:
--       - read the `public_pins` view (location rounded to ~100 m, no secrets)
--       - call add_pin / delete_pin / report_pin functions
--   * Each new pin returns a secret delete_token that is kept in the
--     contributor's browser so only they can delete it. No accounts, no email.

create extension if not exists pgcrypto;

create table if not exists public.rent_pins (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  lat           double precision not null,
  lng           double precision not null,
  bhk           smallint not null check (bhk between 0 and 6),        -- 0 = studio / 1RK, 6 = 6+
  rent          integer  not null check (rent between 1000 and 1000000),
  property_type text not null check (property_type in ('society','builder_floor','independent','pg')),
  furnishing    text not null check (furnishing in ('furnished','semi','unfurnished')),
  society       text check (char_length(society) <= 80),
  maintenance_included boolean,
  deposit_months smallint check (deposit_months between 0 and 12),
  power_backup  text check (power_backup in ('full','partial','none')),
  parking       smallint check (parking between 0 and 4),
  tenant_type   text check (tenant_type in ('family','bachelor')),
  note          text check (char_length(note) <= 140),
  reports       integer not null default 0,
  is_outlier    boolean not null default false,                       -- user confirmed an unusual rent
  delete_token  uuid not null default gen_random_uuid(),
  -- Rough Gurgaon bounding box so pins can't land in another city.
  constraint in_gurgaon check (lat between 28.30 and 28.60 and lng between 76.80 and 77.20)
);

create index if not exists rent_pins_created_idx on public.rent_pins (created_at desc);

alter table public.rent_pins enable row level security;
-- No policies on purpose: anon/authenticated roles get no direct table access.
revoke all on public.rent_pins from anon, authenticated;

-- Public, privacy-safe view. Coordinates rounded to 3 decimals (~110 m).
-- Pins with 3+ reports are hidden.
create or replace view public.public_pins
with (security_invoker = false) as
select
  id,
  created_at,
  round(lat::numeric, 3)::double precision as lat,
  round(lng::numeric, 3)::double precision as lng,
  bhk, rent, property_type, furnishing, society,
  maintenance_included, deposit_months, power_backup, parking, tenant_type,
  note, reports, is_outlier
from public.rent_pins
where reports < 3;

grant select on public.public_pins to anon, authenticated;

-- Add a pin. Returns id + delete_token (the token is only ever shown here).
create or replace function public.add_pin(
  p_lat double precision, p_lng double precision,
  p_bhk smallint, p_rent integer, p_property_type text, p_furnishing text,
  p_society text default null, p_maintenance_included boolean default null,
  p_deposit_months smallint default null, p_power_backup text default null,
  p_parking smallint default null, p_tenant_type text default null,
  p_note text default null, p_is_outlier boolean default false
) returns table (id uuid, delete_token uuid)
language plpgsql security definer set search_path = public as $$
declare
  recent int;
begin
  -- Basic flood protection: max 30 pins per minute across the whole site.
  select count(*) into recent from rent_pins where created_at > now() - interval '1 minute';
  if recent >= 30 then
    raise exception 'Too many pins right now — please try again in a minute.';
  end if;

  return query
  insert into rent_pins (lat, lng, bhk, rent, property_type, furnishing, society,
    maintenance_included, deposit_months, power_backup, parking, tenant_type, note, is_outlier)
  values (p_lat, p_lng, p_bhk, p_rent, p_property_type, p_furnishing,
    nullif(trim(p_society), ''), p_maintenance_included, p_deposit_months,
    p_power_backup, p_parking, p_tenant_type, nullif(trim(p_note), ''), coalesce(p_is_outlier, false))
  returning rent_pins.id, rent_pins.delete_token;
end $$;

-- Delete your own pin (needs the token saved in your browser).
create or replace function public.delete_pin(p_id uuid, p_token uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  delete from rent_pins where id = p_id and delete_token = p_token;
  return found;
end $$;

-- Report a suspicious pin. 3 reports hide it from the public view.
create or replace function public.report_pin(p_id uuid)
returns void
language sql security definer set search_path = public as $$
  update rent_pins set reports = reports + 1 where id = p_id;
$$;

revoke all on function public.add_pin(double precision, double precision, smallint, integer, text, text, text, boolean, smallint, text, smallint, text, text, boolean) from public;
revoke all on function public.delete_pin(uuid, uuid) from public;
revoke all on function public.report_pin(uuid) from public;
grant execute on function public.add_pin(double precision, double precision, smallint, integer, text, text, text, boolean, smallint, text, smallint, text, text, boolean) to anon, authenticated;
grant execute on function public.delete_pin(uuid, uuid) to anon, authenticated;
grant execute on function public.report_pin(uuid) to anon, authenticated;
