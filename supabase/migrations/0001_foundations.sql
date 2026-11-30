-- Skipper Phase 0: vessels, members, trips, tows and the position log.
-- Every row is owned by a vessel; row-level security lets a user see only
-- vessels they are a member of. IDs are made on the device (offline-first).

create extension if not exists postgis;

create type member_role as enum ('owner', 'skipper', 'engineer', 'crew');

create table vessels (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  pln text,                         -- port letters and number, e.g. PD 123
  length_m numeric(5,2),
  home_port text,
  tank_litres integer,
  burn_rate_lph numeric(6,1),
  crew_share_pct numeric(5,2) default 50,
  created_at timestamptz not null default now()
);

create table vessel_members (
  vessel_id uuid not null references vessels(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role member_role not null,
  display_name text,
  primary key (vessel_id, user_id)
);

create table trips (
  id uuid primary key,
  vessel_id uuid not null references vessels(id) on delete cascade,
  number integer not null,
  skipper_id uuid references auth.users(id),
  started_at timestamptz not null,
  ended_at timestamptz,
  departure_port text,
  landing_port text,
  target_species text,
  fuel_onboard_start integer,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
create index trips_vessel_started on trips (vessel_id, started_at desc);
-- only one open trip per vessel
create unique index trips_one_active on trips (vessel_id) where ended_at is null;

create table tows (
  id uuid primary key,
  trip_id uuid not null references trips(id) on delete cascade,
  number integer not null,
  shoot_at timestamptz not null,
  haul_at timestamptz,
  shoot_lat double precision not null,
  shoot_lon double precision not null,
  haul_lat double precision,
  haul_lon double precision,
  track jsonb not null default '[]',  -- [[lat, lon], ...] as sent by the app
  track_geom geography(LineString, 4326), -- filled from track by trigger, for map and area queries
  speed_kn numeric(5,2),
  heading numeric(5,1),
  distance_nm numeric(7,2),
  -- conditions at shoot (filled from Phase 2)
  tide_state text, tide_height_m numeric(4,2), wind_dir text, wind_force smallint, sea_m numeric(4,1), moon_phase text,
  fishing_score smallint,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  unique (trip_id, number)
);
create index tows_geom on tows using gist (track_geom);

create or replace function tows_fill_geom() returns trigger language plpgsql as $$
begin
  if jsonb_array_length(new.track) >= 2 then
    new.track_geom := (
      select st_makeline(array_agg(st_makepoint((p->>1)::float8, (p->>0)::float8) order by ord))::geography
      from jsonb_array_elements(new.track) with ordinality as t(p, ord)
    );
  else
    new.track_geom := null;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger tows_fill_geom before insert or update on tows for each row execute function tows_fill_geom();

create table positions (
  vessel_id uuid not null references vessels(id) on delete cascade,
  at timestamptz not null,
  lat double precision not null,
  lon double precision not null,
  sog numeric(5,2),
  cog numeric(5,1),
  primary key (vessel_id, at)
);

-- ---------- row-level security ----------
create or replace function is_member(v uuid, roles member_role[] default null)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from vessel_members m
    where m.vessel_id = v and m.user_id = auth.uid() and (roles is null or m.role = any(roles))
  )
$$;

alter table vessels enable row level security;
alter table vessel_members enable row level security;
alter table trips enable row level security;
alter table tows enable row level security;
alter table positions enable row level security;

create policy "members read vessel" on vessels for select using (is_member(id));
create policy "owners edit vessel" on vessels for update using (is_member(id, array['owner']::member_role[]));

create policy "members read members" on vessel_members for select using (is_member(vessel_id));
create policy "owners manage members" on vessel_members for all
  using (is_member(vessel_id, array['owner']::member_role[]))
  with check (is_member(vessel_id, array['owner']::member_role[]));

create policy "members read trips" on trips for select using (is_member(vessel_id));
create policy "skippers write trips" on trips for insert
  with check (is_member(vessel_id, array['owner','skipper']::member_role[]));
-- a closed trip can only be changed by an owner
create policy "skippers update open trips" on trips for update
  using (is_member(vessel_id, array['owner']::member_role[])
         or (is_member(vessel_id, array['skipper']::member_role[]) and ended_at is null))
  with check (is_member(vessel_id, array['owner','skipper']::member_role[]));

create policy "members read tows" on tows for select
  using (exists (select 1 from trips t where t.id = trip_id and is_member(t.vessel_id)));
create policy "skippers write tows" on tows for insert
  with check (exists (select 1 from trips t where t.id = trip_id and is_member(t.vessel_id, array['owner','skipper']::member_role[])));
create policy "skippers update tows" on tows for update
  using (exists (select 1 from trips t where t.id = trip_id and is_member(t.vessel_id, array['owner','skipper']::member_role[])));

create policy "members read positions" on positions for select using (is_member(vessel_id));
create policy "skippers write positions" on positions for insert
  with check (is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "skippers upsert positions" on positions for update
  using (is_member(vessel_id, array['owner','skipper']::member_role[]));
