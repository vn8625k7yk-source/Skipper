-- Steaming or fishing, added ports, vessel certificates, and saved client DPR forms.

-- ---------- steaming / fishing ----------
-- A trip starts steaming; Shoot makes it fishing; between tows, over steam_speed_kn
-- for steam_minutes makes it steaming again (the app decides, see src/trips/activity.ts).
alter table vessels
  add column steam_speed_kn numeric(4,1) not null default 4 check (steam_speed_kn > 0),
  add column steam_minutes smallint not null default 10 check (steam_minutes between 1 and 240),
  add column steam_burn_lph numeric(6,1),          -- fuel estimates until a flow meter is fitted
  add column fishing_burn_lph numeric(6,1);

create table trip_activity (
  id uuid primary key,                              -- made on the device
  trip_id uuid not null references trips(id) on delete cascade,
  mode text not null check (mode in ('steaming', 'fishing')),
  started_at timestamptz not null,
  ended_at timestamptz,
  auto boolean not null default false,             -- true: switched to steaming from speed
  updated_by uuid default auth.uid(),
  check (ended_at is null or ended_at >= started_at)
);
create index trip_activity_trip on trip_activity (trip_id, started_at);
-- only one open segment per trip
create unique index trip_activity_one_open on trip_activity (trip_id) where ended_at is null;

alter table trip_activity enable row level security;
create policy "members read activity" on trip_activity for select
  using (exists (select 1 from trips t where t.id = trip_id and is_member(t.vessel_id)));
create policy "skippers log activity" on trip_activity for insert
  with check (exists (select 1 from trips t where t.id = trip_id and is_member(t.vessel_id, array['owner','skipper']::member_role[])));
create policy "skippers close activity" on trip_activity for update
  using (exists (select 1 from trips t where t.id = trip_id and is_member(t.vessel_id, array['owner','skipper']::member_role[])));

-- Hours and estimated litres in each mode, per trip (open segments run to the trip end or now).
create view trip_mode_totals with (security_invoker = true) as
select a.trip_id,
  round(sum(extract(epoch from coalesce(a.ended_at, t.ended_at, now()) - a.started_at)) filter (where a.mode = 'steaming') / 3600, 2) as steaming_hours,
  round(sum(extract(epoch from coalesce(a.ended_at, t.ended_at, now()) - a.started_at)) filter (where a.mode = 'fishing') / 3600, 2) as fishing_hours,
  round(sum(extract(epoch from coalesce(a.ended_at, t.ended_at, now()) - a.started_at)) filter (where a.mode = 'steaming') / 3600
    * coalesce(v.steam_burn_lph, v.burn_rate_lph, 50)) as steaming_litres_est,
  round(sum(extract(epoch from coalesce(a.ended_at, t.ended_at, now()) - a.started_at)) filter (where a.mode = 'fishing') / 3600
    * coalesce(v.fishing_burn_lph, v.burn_rate_lph, 42)) as fishing_litres_est
from trip_activity a join trips t on t.id = a.trip_id join vessels v on v.id = t.vessel_id
group by a.trip_id, v.steam_burn_lph, v.fishing_burn_lph, v.burn_rate_lph;

-- ---------- ports the vessel adds ----------
create table vessel_ports (
  id uuid primary key,
  vessel_id uuid not null references vessels(id) on delete cascade,
  name text not null check (trim(name) <> '' and length(name) <= 40),
  added_by uuid references auth.users(id) default auth.uid(),
  added_at timestamptz not null default now()
);
create unique index vessel_ports_name on vessel_ports (vessel_id, lower(trim(name)));
alter table vessel_ports enable row level security;
create policy "members read ports" on vessel_ports for select using (is_member(vessel_id));
create policy "skippers add ports" on vessel_ports for insert with check (is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "skippers remove ports" on vessel_ports for delete using (is_member(vessel_id, array['owner','skipper']::member_role[]));

-- ---------- vessel certificates ----------
create table vessel_certificates (
  id uuid primary key default gen_random_uuid(),
  vessel_id uuid not null references vessels(id) on delete cascade,
  name text not null check (trim(name) <> ''),   -- e.g. Liferaft service, HRU, EPIRB battery
  category text not null default 'Other',         -- Survey, LSA, FFE, Medical, Radio, Insurance, Licence, Other
  issued_on date,
  expires_on date not null,                       -- expiry or next service due
  photo_path text,                                -- in the private vessel-certs bucket: <vessel_id>/<file>
  read_automatically boolean not null default false,
  added_by uuid references auth.users(id) default auth.uid(),
  added_at timestamptz not null default now(),
  check (issued_on is null or expires_on >= issued_on)
);
create index vessel_certificates_due on vessel_certificates (vessel_id, expires_on);
alter table vessel_certificates enable row level security;
create policy "members read vessel certs" on vessel_certificates for select using (is_member(vessel_id));
create policy "skippers add vessel certs" on vessel_certificates for insert with check (is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "skippers edit vessel certs" on vessel_certificates for update using (is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "skippers delete vessel certs" on vessel_certificates for delete using (is_member(vessel_id, array['owner','skipper']::member_role[]));

-- Save a new certificate, optionally removing the old one(s) of the same type, in one step.
create or replace function add_vessel_certificate(v uuid, cert_name text, cert_category text, issued date, expires date,
  photo text default null, read_auto boolean default false, replace_old boolean default true)
returns uuid language plpgsql security invoker set search_path = public as $$
declare new_id uuid;
begin
  if replace_old then
    delete from vessel_certificates where vessel_id = v and lower(trim(name)) = lower(trim(cert_name));
  end if;
  insert into vessel_certificates (vessel_id, name, category, issued_on, expires_on, photo_path, read_automatically)
  values (v, trim(cert_name), coalesce(nullif(cert_category, ''), 'Other'), issued, expires, photo, read_auto)
  returning id into new_id;
  return new_id;
end $$;

-- What the alerts show: vessel certificates expired or due within 45 days.
create view vessel_certs_due with (security_invoker = true) as
select vessel_id, id, name, category, expires_on, expires_on - current_date as days_left
from vessel_certificates where expires_on <= current_date + 45;

do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public) values ('vessel-certs', 'vessel-certs', false) on conflict do nothing;
    execute $p$create policy "vessel cert photos: members read" on storage.objects for select
      using (bucket_id = 'vessel-certs' and is_member((storage.foldername(name))[1]::uuid))$p$;
    execute $p$create policy "vessel cert photos: skippers upload" on storage.objects for insert
      with check (bucket_id = 'vessel-certs' and is_member((storage.foldername(name))[1]::uuid, array['owner','skipper']::member_role[]))$p$;
    execute $p$create policy "vessel cert photos: skippers delete" on storage.objects for delete
      using (bucket_id = 'vessel-certs' and is_member((storage.foldername(name))[1]::uuid, array['owner','skipper']::member_role[]))$p$;
  end if;
end $$;

-- ---------- client DPR forms ----------
-- A client's own daily report form (e.g. "Brown & May DPR"), read from the file the skipper
-- dropped in, saved for next time with its mailing list.
create table dpr_forms (
  id uuid primary key default gen_random_uuid(),
  vessel_id uuid not null references vessels(id) on delete cascade,
  name text not null check (trim(name) <> ''),
  sections jsonb not null,                        -- [{title, fields:[{label, type, auto?}]}]
  recipients text[] not null default '{}',
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index dpr_forms_name on dpr_forms (vessel_id, lower(trim(name)));
alter table dpr_forms enable row level security;
create policy "skippers read forms" on dpr_forms for select using (is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "skippers manage forms" on dpr_forms for all
  using (is_member(vessel_id, array['owner','skipper']::member_role[]))
  with check (is_member(vessel_id, array['owner','skipper']::member_role[]));

alter table trips add column dpr_form_id uuid references dpr_forms(id) on delete set null;
alter table daily_progress_reports
  add column form_id uuid references dpr_forms(id) on delete set null,
  add column answers jsonb not null default '{}',   -- the client form's boxes, by field
  add column sent_at timestamptz,
  add column sent_to text[] not null default '{}';
-- Sending happens from a server function with an email service (to set up); it records sent_at/sent_to.
