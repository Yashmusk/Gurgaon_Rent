-- Gurgaon Rent — part 2: flat/room/PG listings, flat-seekers, and contact sharing.
-- Run this once in Supabase → SQL Editor → New query → Run (after schema.sql).
--
-- How contact works (no email/SMS needed, so it's free):
--   * Phone numbers are NEVER in the public views.
--   * To see a number, a visitor taps "Contact" and enters their own name + phone.
--     reveal_contact() logs that request and returns the number — rate-limited so
--     nobody can scrape every number.
--   * Listings expire after 45 days, seeker pins after 30. Owners can mark
--     "rented" or delete anytime with the secret token kept in their browser.

-- ---------- Listings (owners: whole flat, room in a flat, or PG bed) ----------
create table if not exists public.listings (
  id             uuid primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null default now() + interval '45 days',
  status         text not null default 'active' check (status in ('active','rented')),
  lat            double precision not null,
  lng            double precision not null,
  listing_type   text not null check (listing_type in ('whole','room','pg')),
  property_type  text not null check (property_type in ('society','builder_floor','independent','pg')),
  bhk            smallint not null check (bhk between 0 and 6),
  rent           integer  not null check (rent between 1000 and 1000000),  -- per room/bed for room & pg
  deposit_months smallint check (deposit_months between 0 and 12),
  furnishing     text not null check (furnishing in ('furnished','semi','unfurnished')),
  society        text check (char_length(society) <= 80),
  available_from text not null check (available_from in ('asap','next_month','flexible')),
  tenant_pref    text check (tenant_pref in ('family','bachelors','any')),
  gender_pref    text check (gender_pref in ('male','female','any')),
  food_pref      text check (food_pref in ('veg','any')),
  smoking_ok     boolean,
  parking        smallint check (parking between 0 and 4),
  power_backup   text check (power_backup in ('full','partial','none')),
  maintenance_included boolean,
  description    text check (char_length(description) <= 400),
  contact_name   text not null check (char_length(trim(contact_name)) between 2 and 60),
  contact_phone  text not null check (contact_phone ~ '^[6-9][0-9]{9}$'),
  reports        integer not null default 0,
  delete_token   uuid not null default gen_random_uuid(),
  constraint listings_in_gurgaon check (lat between 28.30 and 28.60 and lng between 76.80 and 77.20)
);
create index if not exists listings_active_idx on public.listings (status, expires_at);

-- ---------- Seekers (people looking for a flat / room / PG) ----------
create table if not exists public.seekers (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null default now() + interval '30 days',
  lat           double precision not null,
  lng           double precision not null,
  looking_for   text not null check (looking_for in ('whole','room','pg')),
  bhk           smallint check (bhk between 0 and 6),                     -- null = any size
  budget        integer not null check (budget between 1000 and 1000000),
  move_in       text not null check (move_in in ('asap','next_month','flexible')),
  tenant_type   text check (tenant_type in ('family','bachelors')),
  gender        text check (gender in ('male','female','other')),
  food          text check (food in ('veg','nonveg')),
  smoker        boolean,
  needs_parking boolean,
  about         text check (char_length(about) <= 400),
  contact_name  text not null check (char_length(trim(contact_name)) between 2 and 60),
  contact_phone text not null check (contact_phone ~ '^[6-9][0-9]{9}$'),
  reports       integer not null default 0,
  delete_token  uuid not null default gen_random_uuid(),
  constraint seekers_in_gurgaon check (lat between 28.30 and 28.60 and lng between 76.80 and 77.20)
);
create index if not exists seekers_active_idx on public.seekers (expires_at);

-- ---------- Who asked for which number (anti-scraping log) ----------
create table if not exists public.contact_reveals (
  id              bigint generated always as identity primary key,
  created_at      timestamptz not null default now(),
  target_kind     text not null check (target_kind in ('listing','seeker')),
  target_id       uuid not null,
  requester_name  text not null,
  requester_phone text not null
);
create index if not exists contact_reveals_phone_idx on public.contact_reveals (requester_phone, created_at desc);

alter table public.listings enable row level security;
alter table public.seekers enable row level security;
alter table public.contact_reveals enable row level security;
revoke all on public.listings, public.seekers, public.contact_reveals from anon, authenticated;

-- ---------- Public views: no phone, no name, no token; coords rounded ~110 m ----------
create or replace view public.public_listings with (security_invoker = false) as
select id, created_at, expires_at,
  round(lat::numeric, 3)::double precision as lat,
  round(lng::numeric, 3)::double precision as lng,
  listing_type, property_type, bhk, rent, deposit_months, furnishing, society,
  available_from, tenant_pref, gender_pref, food_pref, smoking_ok, parking,
  power_backup, maintenance_included, description, reports
from public.listings
where status = 'active' and expires_at > now() and reports < 3;

create or replace view public.public_seekers with (security_invoker = false) as
select id, created_at, expires_at,
  round(lat::numeric, 3)::double precision as lat,
  round(lng::numeric, 3)::double precision as lng,
  looking_for, bhk, budget, move_in, tenant_type, gender, food, smoker,
  needs_parking, about, reports
from public.seekers
where expires_at > now() and reports < 3;

grant select on public.public_listings, public.public_seekers to anon, authenticated;

-- ---------- Add a listing ----------
create or replace function public.add_listing(
  p_lat double precision, p_lng double precision,
  p_listing_type text, p_property_type text, p_bhk smallint, p_rent integer,
  p_furnishing text, p_available_from text, p_contact_name text, p_contact_phone text,
  p_deposit_months smallint default null, p_society text default null,
  p_tenant_pref text default null, p_gender_pref text default null, p_food_pref text default null,
  p_smoking_ok boolean default null, p_parking smallint default null, p_power_backup text default null,
  p_maintenance_included boolean default null, p_description text default null
) returns table (id uuid, delete_token uuid)
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  select count(*) into n from listings l where l.created_at > now() - interval '1 minute';
  if n >= 20 then raise exception 'Too many listings right now — please try again in a minute.'; end if;
  select count(*) into n from listings l
    where l.contact_phone = p_contact_phone and l.status = 'active' and l.expires_at > now();
  if n >= 5 then raise exception 'This number already has 5 active listings. Mark one as rented or delete it first.'; end if;

  return query
  insert into listings (lat, lng, listing_type, property_type, bhk, rent, furnishing, available_from,
    contact_name, contact_phone, deposit_months, society, tenant_pref, gender_pref, food_pref,
    smoking_ok, parking, power_backup, maintenance_included, description)
  values (p_lat, p_lng, p_listing_type, p_property_type, p_bhk, p_rent, p_furnishing, p_available_from,
    trim(p_contact_name), p_contact_phone, p_deposit_months, nullif(trim(p_society), ''), p_tenant_pref,
    p_gender_pref, p_food_pref, p_smoking_ok, p_parking, p_power_backup, p_maintenance_included,
    nullif(trim(p_description), ''))
  returning listings.id, listings.delete_token;
end $$;

-- ---------- Add a seeker pin ----------
create or replace function public.add_seeker(
  p_lat double precision, p_lng double precision,
  p_looking_for text, p_budget integer, p_move_in text, p_contact_name text, p_contact_phone text,
  p_bhk smallint default null, p_tenant_type text default null, p_gender text default null,
  p_food text default null, p_smoker boolean default null, p_needs_parking boolean default null,
  p_about text default null
) returns table (id uuid, delete_token uuid)
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  select count(*) into n from seekers s where s.created_at > now() - interval '1 minute';
  if n >= 20 then raise exception 'Too many searches right now — please try again in a minute.'; end if;
  select count(*) into n from seekers s where s.contact_phone = p_contact_phone and s.expires_at > now();
  if n >= 3 then raise exception 'This number already has 3 active searches. Delete one first.'; end if;

  return query
  insert into seekers (lat, lng, looking_for, budget, move_in, contact_name, contact_phone, bhk,
    tenant_type, gender, food, smoker, needs_parking, about)
  values (p_lat, p_lng, p_looking_for, p_budget, p_move_in, trim(p_contact_name), p_contact_phone, p_bhk,
    p_tenant_type, p_gender, p_food, p_smoker, p_needs_parking, nullif(trim(p_about), ''))
  returning seekers.id, seekers.delete_token;
end $$;

-- ---------- Owner / seeker self-service (need the secret token) ----------
create or replace function public.set_listing_status(p_id uuid, p_token uuid, p_status text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('active','rented') then raise exception 'Invalid status'; end if;
  update listings set status = p_status,
    expires_at = case when p_status = 'active' then now() + interval '45 days' else expires_at end
  where id = p_id and delete_token = p_token;
  return found;
end $$;

create or replace function public.delete_listing(p_id uuid, p_token uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  delete from listings where id = p_id and delete_token = p_token;
  return found;
end $$;

create or replace function public.delete_seeker(p_id uuid, p_token uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  delete from seekers where id = p_id and delete_token = p_token;
  return found;
end $$;

create or replace function public.report_listing(p_id uuid)
returns void language sql security definer set search_path = public as $$
  update listings set reports = reports + 1 where id = p_id;
$$;

create or replace function public.report_seeker(p_id uuid)
returns void language sql security definer set search_path = public as $$
  update seekers set reports = reports + 1 where id = p_id;
$$;

-- ---------- Reveal a phone number (rate-limited, logged) ----------
create or replace function public.reveal_contact(p_kind text, p_id uuid, p_name text, p_phone text)
returns table (name text, phone text)
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_kind not in ('listing','seeker') then raise exception 'Invalid request'; end if;
  if p_phone !~ '^[6-9][0-9]{9}$' then raise exception 'Please enter a valid 10-digit mobile number.'; end if;
  if char_length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Please enter your name.'; end if;

  select count(*) into n from contact_reveals r
    where r.requester_phone = p_phone and r.created_at > now() - interval '24 hours';
  if n >= 20 then raise exception 'You have viewed 20 numbers today — please try again tomorrow.'; end if;
  select count(*) into n from contact_reveals r where r.created_at > now() - interval '1 minute';
  if n >= 60 then raise exception 'Too many requests right now — please try again in a minute.'; end if;

  if p_kind = 'listing' then
    return query select l.contact_name, l.contact_phone from listings l
      where l.id = p_id and l.status = 'active' and l.expires_at > now() and l.reports < 3;
  else
    return query select s.contact_name, s.contact_phone from seekers s
      where s.id = p_id and s.expires_at > now() and s.reports < 3;
  end if;
  if not found then raise exception 'This post is no longer available.'; end if;

  insert into contact_reveals (target_kind, target_id, requester_name, requester_phone)
  values (p_kind, p_id, trim(p_name), p_phone);
end $$;

grant execute on function public.add_listing, public.add_seeker, public.set_listing_status,
  public.delete_listing, public.delete_seeker, public.report_listing, public.report_seeker,
  public.reveal_contact to anon, authenticated;
