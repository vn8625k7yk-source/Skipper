-- Tow conditions: the springs/neaps numbers are pulled out of the jsonb for reports.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
insert into vessels (id, name) values ('10000000-0000-0000-0000-000000000003', 'Tide test');
insert into trips (id, vessel_id, number, started_at, start_conditions)
values ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000003', 1, now(), '{"tide_cycle":"making"}');
insert into tows (id, trip_id, number, shoot_at, shoot_lat, shoot_lon, shoot_conditions)
values ('40000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000003', 1, now(), 57.9, -0.9,
        '{"tide_cycle":"springs","days_since_springs":1.2,"days_since_neaps":8.6,"spring_ratio":0.93}');
do $$ begin
  if (select tide_cycle || '/' || days_since_springs || '/' || spring_ratio from tows where number = 1 and trip_id = '20000000-0000-0000-0000-000000000003')
     <> 'springs/1.2/0.93' then raise exception 'FAIL: tide columns not filled from shoot_conditions'; end if;
end $$;
\echo ALL TIDE CONDITION CHECKS PASSED
