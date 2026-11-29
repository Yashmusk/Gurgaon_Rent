-- Gurgaon Rent — part 3: "find a flatmate to rent with".
-- Run once in Supabase → SQL Editor → New query → Run (after 002).
--
-- A seeker can say "I want a flatmate to rent a place together". Those seekers
-- are matched with each other (nearby, compatible) so they can swap numbers and
-- go flat- or PG-hunting together. `bhk` on such a post = the flat size they'd
-- rent together; `budget` = their own share.

alter table public.seekers add column if not exists wants_partner boolean not null default false;

-- Re-create the public view with the new column added at the end (still no phone/name/token).
create or replace view public.public_seekers with (security_invoker = false) as
select id, created_at, expires_at,
  round(lat::numeric, 3)::double precision as lat,
  round(lng::numeric, 3)::double precision as lng,
  looking_for, bhk, budget, move_in, tenant_type, gender, food, smoker,
  needs_parking, about, reports, wants_partner
from public.seekers
where expires_at > now() and reports < 3;

grant select on public.public_seekers to anon, authenticated;

-- Replace add_seeker with a version that accepts p_wants_partner.
-- Drop EVERY existing add_seeker first (whatever its parameters) so exactly one remains —
-- two overloads would confuse the API. Safe to run this file again.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p
           where p.proname = 'add_seeker' and p.pronamespace = 'public'::regnamespace loop
    execute 'drop function ' || f.sig;
  end loop;
end $$;

create or replace function public.add_seeker(
  p_lat double precision, p_lng double precision,
  p_looking_for text, p_budget integer, p_move_in text, p_contact_name text, p_contact_phone text,
  p_bhk smallint default null, p_tenant_type text default null, p_gender text default null,
  p_food text default null, p_smoker boolean default null, p_needs_parking boolean default null,
  p_about text default null, p_wants_partner boolean default false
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
    tenant_type, gender, food, smoker, needs_parking, about, wants_partner)
  values (p_lat, p_lng, p_looking_for, p_budget, p_move_in, trim(p_contact_name), p_contact_phone, p_bhk,
    p_tenant_type, p_gender, p_food, p_smoker, p_needs_parking, nullif(trim(p_about), ''), coalesce(p_wants_partner, false))
  returning seekers.id, seekers.delete_token;
end $$;

grant execute on function public.add_seeker(double precision, double precision, text, integer, text, text, text,
  smallint, text, text, text, boolean, boolean, text, boolean) to anon, authenticated;

-- Tell the API layer to pick up the new function right away.
notify pgrst, 'reload schema';
