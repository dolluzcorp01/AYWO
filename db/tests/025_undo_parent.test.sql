-- 0061: removing a parent who is in a couple can be undone. Before, the undo put a parent-child row back before the
-- couple it points at existed, and the database refused the lot.
begin;
create extension if not exists pgtap;
select plan(11);

insert into auth.users (id, email, phone, phone_confirmed_at) values
  ('00000000-0000-0000-0000-0000000061a1', 'undo1@test.local', '919800006101', now());
insert into trees (id, name, creator_id) values
  ('10000000-0000-0000-0000-0000000061a1', 'Undo family', '00000000-0000-0000-0000-0000000061a1');
insert into persons (id, tree_id, display_name, created_by) values
  ('20000000-0000-0000-0000-0000000061a1', '10000000-0000-0000-0000-0000000061a1', 'Me', '00000000-0000-0000-0000-0000000061a1'),
  ('20000000-0000-0000-0000-0000000061a2', '10000000-0000-0000-0000-0000000061a1', 'Father', '00000000-0000-0000-0000-0000000061a1'),
  ('20000000-0000-0000-0000-0000000061a3', '10000000-0000-0000-0000-0000000061a1', 'Mother', '00000000-0000-0000-0000-0000000061a1');
insert into unions (id, tree_id, partner1_id, partner2_id) values
  ('30000000-0000-0000-0000-0000000061a1', '10000000-0000-0000-0000-0000000061a1', '20000000-0000-0000-0000-0000000061a2', '20000000-0000-0000-0000-0000000061a3');
insert into parent_child (tree_id, parent_id, child_id, union_id) values
  ('10000000-0000-0000-0000-0000000061a1', '20000000-0000-0000-0000-0000000061a2', '20000000-0000-0000-0000-0000000061a1', '30000000-0000-0000-0000-0000000061a1'),
  ('10000000-0000-0000-0000-0000000061a1', '20000000-0000-0000-0000-0000000061a3', '20000000-0000-0000-0000-0000000061a1', '30000000-0000-0000-0000-0000000061a1');

create function test_login(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;
grant execute on function test_login(uuid) to authenticated;

select test_login('00000000-0000-0000-0000-0000000061a1');
select is(person_delete('20000000-0000-0000-0000-0000000061a2') ->> 'status', 'saved', 'a father who is in a couple is removed');
reset role;
select isnt((select deleted_at from persons where id = '20000000-0000-0000-0000-0000000061a2'), null, 'he is marked removed');
select is((select count(*)::int from parent_child where parent_id = '20000000-0000-0000-0000-0000000061a2'), 0, 'his link to the child is gone');

select test_login('00000000-0000-0000-0000-0000000061a1');
select lives_ok($$ select history_revert(p_batch => (select batch_id from history where table_name = 'persons'
  and row_id = '20000000-0000-0000-0000-0000000061a2' and after ->> 'deleted_at' is not null)) $$, 'one undo brings him back');
reset role;
select is((select deleted_at from persons where id = '20000000-0000-0000-0000-0000000061a2'), null, 'he is no longer removed');
select is((select count(*)::int from unions where id = '30000000-0000-0000-0000-0000000061a1'
  and partner1_id = '20000000-0000-0000-0000-0000000061a2' and partner2_id = '20000000-0000-0000-0000-0000000061a3'), 1, 'the couple is back as it was');
select is((select count(*)::int from parent_child where child_id = '20000000-0000-0000-0000-0000000061a1'
  and union_id = '30000000-0000-0000-0000-0000000061a1'), 2, 'both parents are the child''s parents again, through the couple');
select is((select count(*)::int from parent_child where parent_id = '20000000-0000-0000-0000-0000000061a2'
  and child_id = '20000000-0000-0000-0000-0000000061a1'), 1, 'the father''s own link is back');

-- An undo holds the keys until its own transaction ends. This whole test is one transaction, so end the hold here
-- the way a commit would: every row the undo put back must pass the keys.
select lives_ok($$ set constraints all immediate $$, 'everything the undo put back passes the family-shape keys');

-- The keys were only moved later, not switched off: a broken family link is still refused.
select throws_ok($$ insert into parent_child (tree_id, parent_id, child_id) values ('10000000-0000-0000-0000-0000000061a1',
  '20000000-0000-0000-0000-0000000061ff', '20000000-0000-0000-0000-0000000061a1') $$, '23503', null, 'a parent who does not exist is still refused');
select throws_ok($$ insert into parent_child (tree_id, parent_id, child_id, union_id) values ('10000000-0000-0000-0000-0000000061a1',
  '20000000-0000-0000-0000-0000000061a3', '20000000-0000-0000-0000-0000000061a2', '30000000-0000-0000-0000-0000000061ff') $$, '23503', null, 'a couple that does not exist is still refused');

select * from finish();
rollback;
