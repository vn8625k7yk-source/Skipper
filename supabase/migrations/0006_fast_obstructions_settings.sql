-- Fast button obstructions, the skipper's species/grades/markets settings, and DPR PDFs.

-- ---------- obstructions ----------
-- Dropped by the Fast button where the gear came fast (or marked by hand), then edited by the skipper.
create table obstructions (
  id uuid primary key,                              -- made on the device
  vessel_id uuid not null references vessels(id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lon double precision not null check (lon between -180 and 180),
  geom geography(Point, 4326) generated always as (st_setsrid(st_makepoint(lon, lat), 4326)::geography) stored,
  kind text not null check (kind in ('Came fast', 'Wreck', 'Rock / hard ground', 'Lost gear', 'Cable / pipeline', 'Other')),
  name text not null check (trim(name) <> '' and length(name) <= 60),
  depth text,
  damage text,
  notes text,
  trip_id uuid references trips(id) on delete set null,
  tow_id uuid references tows(id) on delete set null,
  marked_at timestamptz not null,
  freed_at timestamptz,
  marked_by text,
  updated_by uuid default auth.uid(),
  check (freed_at is null or freed_at >= marked_at)
);
create index obstructions_vessel on obstructions (vessel_id);
create index obstructions_geom on obstructions using gist (geom);
alter table obstructions enable row level security;
-- skippers mark and edit; all crew can see them (they matter to whoever is on watch)
create policy "members read obstructions" on obstructions for select using (is_member(vessel_id));
create policy "skippers mark obstructions" on obstructions for insert with check (is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "skippers edit obstructions" on obstructions for update using (is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "skippers delete obstructions" on obstructions for delete using (is_member(vessel_id, array['owner','skipper']::member_role[]));

-- Obstructions within a distance of a position, nearest first (for warnings when shooting).
create or replace function obstructions_near(v uuid, at_lat double precision, at_lon double precision, within_nm numeric default 1)
returns table (id uuid, name text, kind text, distance_nm numeric) language sql stable security invoker set search_path = public as $$
  select o.id, o.name, o.kind, round((st_distance(o.geom, st_setsrid(st_makepoint(at_lon, at_lat), 4326)::geography) / 1852)::numeric, 2)
  from obstructions o
  where o.vessel_id = v and st_dwithin(o.geom, st_setsrid(st_makepoint(at_lon, at_lat), 4326)::geography, within_nm * 1852)
  order by 4
$$;

-- ---------- the skipper's settings ----------
-- {species:[{name, unit, kg_per_unit, in_use, grades:[{name, price_per_kg}]}], markets:[{name, pct}], cost_categories:[...]}
-- Checked in the app (src/settings/catalog.ts) before saving; the basic shape is checked here too.
create table vessel_catalog (
  vessel_id uuid primary key references vessels(id) on delete cascade,
  catalog jsonb not null check (
    jsonb_typeof(catalog->'species') = 'array' and jsonb_array_length(catalog->'species') > 0
    and jsonb_typeof(catalog->'markets') = 'array' and jsonb_array_length(catalog->'markets') > 0
    and jsonb_typeof(catalog->'cost_categories') = 'array'),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
alter table vessel_catalog enable row level security;
create policy "members read settings" on vessel_catalog for select using (is_member(vessel_id));
create policy "skippers save settings" on vessel_catalog for insert with check (is_member(vessel_id, array['owner','skipper']::member_role[]));
create policy "skippers change settings" on vessel_catalog for update using (is_member(vessel_id, array['owner','skipper']::member_role[]));

-- ---------- DPRs as PDFs ----------
-- The PDF made from each daily report, kept with it and attached when it is emailed.
alter table daily_progress_reports add column pdf_path text;   -- in the private dpr-pdfs bucket: <vessel_id>/<trip_id>/<date>.pdf
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public) values ('dpr-pdfs', 'dpr-pdfs', false) on conflict do nothing;
    execute $p$create policy "dpr pdfs: skippers read" on storage.objects for select
      using (bucket_id = 'dpr-pdfs' and is_member((storage.foldername(name))[1]::uuid, array['owner','skipper']::member_role[]))$p$;
    execute $p$create policy "dpr pdfs: skippers upload" on storage.objects for insert
      with check (bucket_id = 'dpr-pdfs' and is_member((storage.foldername(name))[1]::uuid, array['owner','skipper']::member_role[]))$p$;
  end if;
end $$;
