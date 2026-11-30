-- Crew details and certificates, "approved for sea", guard jobs with daily
-- progress reports, and the engineer's checklists (Stewart, 30 Nov 2026).
--
-- Personal data: address, date of birth and next of kin are personal data;
-- medication is health data (UK GDPR special category). They are kept in their
-- own tables that only the crew member and the vessel's skippers and owners
-- can read, are given with a recorded consent, and are deleted a set time
-- after the person leaves the vessel (purge_former_crew_personal_data).

-- ---------- crew personal details ----------
alter table vessel_members add column left_at timestamptz;   -- set when removed; data purged later

create table crew_profiles (
  vessel_id uuid not null references vessels(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  address text not null,
  date_of_birth date not null,
  nok_name text not null,
  nok_relationship text,
  nok_phone text not null,
  consent_at timestamptz not null default now(),
  consent_text text not null,          -- the exact words agreed to
  updated_at timestamptz not null default now(),
  primary key (vessel_id, user_id)
);

-- Health data kept apart so access can be narrowed further without touching the rest.
create table crew_medical (
  vessel_id uuid not null references vessels(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  medication text not null,            -- 'None' is a valid answer
  updated_at timestamptz not null default now(),
  primary key (vessel_id, user_id)
);

alter table crew_profiles enable row level security;
alter table crew_medical enable row level security;
-- the person themselves, or the vessel's skippers and owners; nobody else
create policy "own or skipper reads profile" on crew_profiles for select
  using (user_id = auth.uid() or is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "own profile insert" on crew_profiles for insert
  with check (user_id = auth.uid() and is_member(vessel_id));
create policy "own or skipper updates profile" on crew_profiles for update
  using (user_id = auth.uid() or is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "skipper deletes profile" on crew_profiles for delete
  using (user_id = auth.uid() or is_member(vessel_id, array['owner','skipper']::member_role[]));

create policy "own or skipper reads medical" on crew_medical for select
  using (user_id = auth.uid() or is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "own medical insert" on crew_medical for insert
  with check (user_id = auth.uid() and is_member(vessel_id));
create policy "own medical update" on crew_medical for update
  using (user_id = auth.uid());
create policy "own or skipper deletes medical" on crew_medical for delete
  using (user_id = auth.uid() or is_member(vessel_id, array['owner','skipper']::member_role[]));

-- Delete personal and health details of people who left more than `keep` ago.
-- Signatures and certificates stay as the owner's safety record.
create or replace function purge_former_crew_personal_data(keep interval default interval '12 months')
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  delete from crew_medical c using vessel_members m
    where m.vessel_id = c.vessel_id and m.user_id = c.user_id and m.left_at < now() - keep;
  delete from crew_profiles c using vessel_members m
    where m.vessel_id = c.vessel_id and m.user_id = c.user_id and m.left_at < now() - keep;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function purge_former_crew_personal_data(interval) from public;

-- ---------- certificates ----------
create table vessel_required_certs (
  vessel_id uuid not null references vessels(id) on delete cascade,
  cert_type text not null,
  primary key (vessel_id, cert_type)
);
-- the basic set every fisher needs (prototype list; each vessel can change it)
insert into vessel_required_certs (vessel_id, cert_type)
  select v.id, t from vessels v,
  unnest(array['Sea Survival','Fire Fighting','First Aid','Safety Awareness','Medical (ENG1)']) t;
create or replace function add_default_required_certs() returns trigger language plpgsql as $$
begin
  insert into vessel_required_certs (vessel_id, cert_type)
  select new.id, t from unnest(array['Sea Survival','Fire Fighting','First Aid','Safety Awareness','Medical (ENG1)']) t;
  return new;
end $$;
create trigger vessels_default_required_certs after insert on vessels
  for each row execute function add_default_required_certs();

create table crew_certificates (
  id uuid primary key default gen_random_uuid(),
  vessel_id uuid not null references vessels(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  cert_type text not null check (trim(cert_type) <> ''),
  completed_on date,
  expires_on date,                      -- null: does not expire
  photo_path text,                      -- in the private crew-certs storage bucket
  read_automatically boolean not null default false,
  added_by uuid references auth.users(id) default auth.uid(),
  added_at timestamptz not null default now(),
  check (expires_on is null or completed_on is null or expires_on >= completed_on)
);
create index crew_certificates_member on crew_certificates (vessel_id, user_id);
create index crew_certificates_expiry on crew_certificates (vessel_id, expires_on);

alter table vessel_required_certs enable row level security;
alter table crew_certificates enable row level security;
create policy "members read required certs" on vessel_required_certs for select using (is_member(vessel_id));
create policy "skippers manage required certs" on vessel_required_certs for all
  using (is_member(vessel_id, array['owner','skipper']::member_role[]))
  with check (is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "own or skipper reads certs" on crew_certificates for select
  using (user_id = auth.uid() or is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "own or skipper adds certs" on crew_certificates for insert
  with check ((user_id = auth.uid() and is_member(vessel_id)) or is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "skipper edits certs" on crew_certificates for update
  using (is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "skipper removes certs" on crew_certificates for delete
  using (is_member(vessel_id, array['owner','skipper']::member_role[]));

-- Private bucket for certificate photos: <vessel_id>/<user_id>/<file>. Only on Supabase.
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public) values ('crew-certs', 'crew-certs', false) on conflict do nothing;
    execute $p$create policy "crew cert photos: own or skipper" on storage.objects for select
      using (bucket_id = 'crew-certs' and ((storage.foldername(name))[2]::uuid = auth.uid()
        or is_member((storage.foldername(name))[1]::uuid, array['owner','skipper']::member_role[])))$p$;
    execute $p$create policy "crew cert photos: upload own or as skipper" on storage.objects for insert
      with check (bucket_id = 'crew-certs' and ((storage.foldername(name))[2]::uuid = auth.uid()
        or is_member((storage.foldername(name))[1]::uuid, array['owner','skipper']::member_role[])))$p$;
  end if;
end $$;

-- ---------- approved for sea ----------
-- Everything needed before someone can be ticked aboard: details given, required
-- certificates held and in date, induction done, every current RA/SOP signed,
-- and the skipper has confirmed who they are.
create or replace function sea_readiness(v uuid, u uuid)
returns table (details boolean, missing_certs text[], induction boolean, unsigned_documents integer, confirmed boolean, approved boolean)
language sql stable security definer set search_path = public as $$
  with m as (select * from vessel_members where vessel_id = v and user_id = u and left_at is null),
  d as (select exists (select 1 from crew_profiles p where p.vessel_id = v and p.user_id = u)
           and exists (select 1 from crew_medical c where c.vessel_id = v and c.user_id = u) as ok),
  c as (select coalesce(array_agg(r.cert_type order by r.cert_type), '{}') as missing from vessel_required_certs r
        where r.vessel_id = v and not exists (select 1 from crew_certificates x where x.vessel_id = v and x.user_id = u
          and lower(x.cert_type) = lower(r.cert_type) and (x.expires_on is null or x.expires_on >= current_date))),
  docs as (select sd.id, sd.kind,
             exists (select 1 from safety_acknowledgements a where a.document_id = sd.id and a.rev = sd.current_rev and a.user_id = u) as signed
           from safety_documents sd, m
           where sd.vessel_id = v and not sd.archived and sd.current_rev > 0 and m.role = any(sd.required_roles)),
  i as (select coalesce(bool_and(signed), false) as ok from docs where kind = 'induction'),
  s as (select count(*) filter (where not signed and kind <> 'induction')::integer as n from docs)
  select d.ok, c.missing, i.ok, s.n, coalesce((select status = 'approved' from m), false),
         d.ok and cardinality(c.missing) = 0 and i.ok and s.n = 0 and coalesce((select status = 'approved' from m), false)
  from d, c, i, s
$$;

-- Readiness for everyone the viewer may see: themselves, or the whole crew for skippers and owners.
create or replace view crew_sea_readiness with (security_invoker = true) as
select m.vessel_id, m.user_id, m.display_name, m.role, r.*
from vessel_members m, lateral sea_readiness(m.vessel_id, m.user_id) r
where m.left_at is null
  and (m.user_id = auth.uid() or is_member(m.vessel_id, array['owner','skipper']::member_role[]));

-- ---------- trips: fishing or guard job, and who is aboard ----------
alter table trips add column trip_type text not null default 'fishing' check (trip_type in ('fishing', 'guard'));
alter table trips add column guard_client text;
alter table trips add column guard_site text;
alter table trips add column guard_ref text;          -- contract or PO number
alter table trips add column day_rate numeric(10,2);
alter table trips add constraint guard_needs_client check (trip_type <> 'guard' or (guard_client is not null and day_rate is not null));

create table trip_crew (
  trip_id uuid not null references trips(id) on delete cascade,
  user_id uuid not null references auth.users(id),
  ticked_by uuid references auth.users(id) default auth.uid(),
  ticked_at timestamptz not null default now(),
  primary key (trip_id, user_id)
);
alter table trip_crew enable row level security;
create policy "skippers read trip crew" on trip_crew for select
  using (exists (select 1 from trips t where t.id = trip_id and is_member(t.vessel_id, array['owner','skipper']::member_role[])));
create policy "skippers tick crew" on trip_crew for insert
  with check (exists (select 1 from trips t where t.id = trip_id and is_member(t.vessel_id, array['owner','skipper']::member_role[])));
create policy "skippers untick crew" on trip_crew for delete
  using (exists (select 1 from trips t where t.id = trip_id and is_member(t.vessel_id, array['owner','skipper']::member_role[])));

-- Only crew approved for sea can be ticked aboard.
create or replace function trip_crew_check() returns trigger language plpgsql security definer set search_path = public as $$
declare v uuid; ok boolean;
begin
  select vessel_id into v from trips where id = new.trip_id;
  select approved into ok from sea_readiness(v, new.user_id);
  if not coalesce(ok, false) then raise exception 'This crew member is not approved for sea yet'; end if;
  return new;
end $$;
create trigger trip_crew_check before insert on trip_crew for each row execute function trip_crew_check();

-- ---------- daily progress reports (guard jobs) ----------
create table daily_progress_reports (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references trips(id) on delete cascade,
  report_date date not null,
  status text not null,                 -- on station, standby in port, transit, crew change, off hire
  on_station_from time,
  on_station_to time,
  activities text,
  vessels_warned integer not null default 0 check (vessels_warned >= 0),
  incidents text,
  fuel_remaining integer,
  auto jsonb not null default '{}',     -- position, wind, sea, tide, springs/neaps, crew list, filled by the app
  signed_name text not null,
  signed_by uuid not null references auth.users(id) default auth.uid(),
  signed_at timestamptz not null default now(),
  unique (trip_id, report_date)
);
alter table daily_progress_reports enable row level security;
create policy "skippers read reports" on daily_progress_reports for select
  using (exists (select 1 from trips t where t.id = trip_id and is_member(t.vessel_id, array['owner','skipper']::member_role[])));
create policy "skippers write reports" on daily_progress_reports for insert
  with check (signed_by = auth.uid() and exists (select 1 from trips t where t.id = trip_id and t.trip_type = 'guard'
    and is_member(t.vessel_id, array['owner','skipper']::member_role[])));
create policy "skippers correct reports" on daily_progress_reports for update
  using (exists (select 1 from trips t where t.id = trip_id and is_member(t.vessel_id, array['owner','skipper']::member_role[])));

-- ---------- engineer's checks ----------
create table maintenance_checklists (
  vessel_id uuid not null references vessels(id) on delete cascade,
  kind text not null check (kind in ('daily', 'trip', 'landing')),
  items text[] not null,
  updated_at timestamptz not null default now(),
  primary key (vessel_id, kind)
);
create table maintenance_check_records (
  id uuid primary key default gen_random_uuid(),
  vessel_id uuid not null references vessels(id) on delete cascade,
  kind text not null check (kind in ('daily', 'trip', 'landing')),
  trip_id uuid references trips(id) on delete set null,
  items jsonb not null,                 -- [{"item": "...", "ok": true|false, "note": "..."}]
  problems integer generated always as (jsonb_array_length(jsonb_path_query_array(items, '$[*] ? (@.ok == false)'))) stored,
  done_by uuid not null references auth.users(id) default auth.uid(),
  done_at timestamptz not null default now()
);
create index maintenance_check_records_vessel on maintenance_check_records (vessel_id, kind, done_at desc);
alter table maintenance_checklists enable row level security;
alter table maintenance_check_records enable row level security;
create policy "crew with maintenance read lists" on maintenance_checklists for select
  using (is_member(vessel_id, array['owner','skipper','engineer']::member_role[]));
create policy "skippers set lists" on maintenance_checklists for all
  using (is_member(vessel_id, array['owner','skipper']::member_role[]))
  with check (is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "maintenance crew read checks" on maintenance_check_records for select
  using (is_member(vessel_id, array['owner','skipper','engineer']::member_role[]));
create policy "maintenance crew record checks" on maintenance_check_records for insert
  with check (done_by = auth.uid() and is_member(vessel_id, array['owner','skipper','engineer']::member_role[]));
-- no update or delete: a check record stands as done

-- ---------- GDPR: erasure on request, and the 12-month purge ----------
-- A crew member can delete their own personal and health details at any time
-- (right to erasure). Their signatures and certificates stay as the safety record.
create or replace function erase_my_personal_data(v uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  delete from crew_medical where vessel_id = v and user_id = auth.uid();
  delete from crew_profiles where vessel_id = v and user_id = auth.uid();
end $$;

-- Removing someone from the vessel: they lose access at once; personal details go 12 months later.
create or replace function remove_member(v uuid, member uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_member(v, array['owner','skipper']::member_role[]) then raise exception 'Only skippers and owners can remove crew'; end if;
  update vessel_members set left_at = now() where vessel_id = v and user_id = member and left_at is null;
  if not found then raise exception 'Not a current member of this vessel'; end if;
end $$;

-- Leavers lose access straight away.
create or replace function is_member(v uuid, roles member_role[] default null)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from vessel_members m
    where m.vessel_id = v and m.user_id = auth.uid() and m.left_at is null and (roles is null or m.role = any(roles))
  )
$$;

-- Run the purge every night where pg_cron is available (Supabase: enable the pg_cron extension).
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('purge-former-crew', '15 3 * * *', $c$select purge_former_crew_personal_data(interval '12 months')$c$);
  end if;
end $$;
