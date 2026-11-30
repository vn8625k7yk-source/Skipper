-- Conditions at trip start, shoot and haul: moon phase, springs/neaps and days
-- from each, and (when online sources are added) tide state and weather.
-- Kept as jsonb as sent by the app, with the main numbers pulled out as
-- columns so tows can be compared by springs/neaps in reports.

alter table trips add column start_conditions jsonb;
alter table tows add column shoot_conditions jsonb;
alter table tows add column haul_conditions jsonb;

alter table tows add column tide_cycle text
  generated always as (shoot_conditions->>'tide_cycle') stored;              -- springs, taking off, neaps, making
alter table tows add column days_since_springs numeric(4,1)
  generated always as ((shoot_conditions->>'days_since_springs')::numeric) stored;
alter table tows add column days_since_neaps numeric(4,1)
  generated always as ((shoot_conditions->>'days_since_neaps')::numeric) stored;
alter table tows add column spring_ratio numeric(3,2)
  generated always as ((shoot_conditions->>'spring_ratio')::numeric) stored; -- 1 = top of springs, 0 = bottom of neaps

create index tows_tide_cycle on tows (tide_cycle);
