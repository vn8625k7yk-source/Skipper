-- Fast obstructions, skipper settings, DPR PDF path.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users values ('00000000-0000-0000-0000-0000000006a1'), ('00000000-0000-0000-0000-0000000006b1');
insert into vessels (id, name) values ('10000000-0000-0000-0000-000000000006', 'Accord');
insert into vessel_members (vessel_id, user_id, role, display_name) values
  ('10000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-0000000006a1', 'skipper', 'Peter'),
  ('10000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-0000000006b1', 'crew', 'Deckhand');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000006a1';
insert into trips (id, vessel_id, number, started_at) values ('20000000-0000-0000-0000-000000000061', '10000000-0000-0000-0000-000000000006', 1, now() - interval '5 hours');
insert into tows (id, trip_id, number, shoot_at, shoot_lat, shoot_lon) values ('40000000-0000-0000-0000-000000000061', '20000000-0000-0000-0000-000000000061', 1, now() - interval '2 hours', 57.57, -1.23);

-- Fast: dropped, then edited and freed
insert into obstructions (id, vessel_id, lat, lon, kind, name, trip_id, tow_id, marked_at) values
  ('80000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000006', 57.578, -1.215, 'Came fast', 'Fast · trip 1 tow 1',
   '20000000-0000-0000-0000-000000000061', '40000000-0000-0000-0000-000000000061', now() - interval '1 hour'),
  ('80000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000006', 57.9, -0.9, 'Wreck', 'Old wreck', null, null, now() - interval '200 days');
update obstructions set name = 'Rock south of wreck', kind = 'Rock / hard ground', depth = '64 fm', freed_at = marked_at + interval '25 minutes'
  where id = '80000000-0000-0000-0000-000000000001';
do $$ begin
  if (select array_agg(name) from obstructions_near('10000000-0000-0000-0000-000000000006', 57.57, -1.23, 1)) <> array['Rock south of wreck'] then
    raise exception 'FAIL: nearby obstruction not found, or a far one included'; end if;
  if (select distance_nm from obstructions_near('10000000-0000-0000-0000-000000000006', 57.57, -1.23)) not between 0.6 and 0.8 then
    raise exception 'FAIL: distance %', (select distance_nm from obstructions_near('10000000-0000-0000-0000-000000000006', 57.57, -1.23)); end if;
end $$;
do $$ begin
  update obstructions set freed_at = marked_at - interval '1 minute' where id = '80000000-0000-0000-0000-000000000001';
  raise exception 'FAIL: freed before fast accepted';
exception when check_violation then null;
end $$;
do $$ begin
  insert into obstructions (id, vessel_id, lat, lon, kind, name, marked_at) values ('80000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000006', 57, -1, 'Monster', 'x', now());
  raise exception 'FAIL: unknown kind accepted';
exception when check_violation then null;
end $$;

-- settings: Cod and Haddock grades
insert into vessel_catalog (vessel_id, catalog) values ('10000000-0000-0000-0000-000000000006',
  '{"species":[{"name":"Cod","unit":"box","kg_per_unit":40,"in_use":true,"grades":[{"name":"Sprag","price_per_kg":4.8},{"name":"Med","price_per_kg":3.9}]},
               {"name":"Haddock","unit":"box","kg_per_unit":40,"in_use":true,"grades":[{"name":"Pinger","price_per_kg":2.9}]}],
    "markets":[{"name":"Peterhead","pct":100}],"cost_categories":["Ice"]}');
do $$ begin
  update vessel_catalog set catalog = '{"species":[],"markets":[],"cost_categories":[]}';
  raise exception 'FAIL: empty settings accepted';
exception when check_violation then null;
end $$;
update daily_progress_reports set pdf_path = 'x' where false; -- column exists

-- crew: see obstructions and settings; cannot change either
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000006b1';
do $$ begin
  if (select count(*) from obstructions) <> 2 then raise exception 'FAIL: crew cannot see obstructions'; end if;
  if (select catalog->'species'->0->'grades'->0->>'name' from vessel_catalog) <> 'Sprag' then raise exception 'FAIL: crew cannot read settings'; end if;
end $$;
delete from obstructions;
update vessel_catalog set catalog = catalog || '{"cost_categories":["Hacked"]}';
do $$ begin
  insert into obstructions (id, vessel_id, lat, lon, kind, name, marked_at) values ('80000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000006', 57, -1, 'Other', 'x', now());
  raise exception 'FAIL: crew marked an obstruction';
exception when insufficient_privilege then null;
end $$;
reset role;
do $$ begin
  if (select count(*) from obstructions) <> 2 then raise exception 'FAIL: crew deleted obstructions'; end if;
  if (select catalog->'cost_categories'->>0 from vessel_catalog) <> 'Ice' then raise exception 'FAIL: crew changed settings'; end if;
end $$;
\echo 'ALL FAST, OBSTRUCTION AND SETTINGS TESTS PASSED'
