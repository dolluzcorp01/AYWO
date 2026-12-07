-- 0062: the owner of a number that asked not to get SOS texts can turn them back on; nobody else can.
begin;
create extension if not exists pgtap;
select plan(7);

insert into auth.users (id, email, phone, phone_confirmed_at) values
  ('00000000-0000-0000-0000-0000000062a1', 'sr1@test.local', '919800006201', now()),
  ('00000000-0000-0000-0000-0000000062a2', 'sr2@test.local', '919800006202', now());
insert into sos_number_stops (phone) values ('+919800006201');

create function test_login(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;
grant execute on function test_login(uuid) to authenticated;

select test_login('00000000-0000-0000-0000-0000000062a2');
select is(sos_my_number_stopped(), false, 'someone else does not see the stop as theirs');
select is(sos_my_number_resume(), false, 'and cannot lift a stop on another number');
reset role;
select ok(exists (select 1 from sos_number_stops where phone = '+919800006201'), 'the stop is still there');

select test_login('00000000-0000-0000-0000-0000000062a1');
select is(sos_my_number_stopped(), true, 'the owner sees their number is stopped');
select is(sos_my_number_resume(), true, 'the owner turns SOS texts back on');
select is(sos_my_number_stopped(), false, 'and it is off the list');
reset role;

set local role anon;
select throws_ok($$ select sos_my_number_resume() $$, '42501', null, 'not callable without signing in');
reset role;

select * from finish();
rollback;
