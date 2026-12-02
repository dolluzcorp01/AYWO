-- Undo could not bring back a parent who was in a couple.
--
-- Removing a person writes several rows in one batch: the couple row is deleted, the parent-child rows that point at
-- that couple are cleared, and the person is marked removed. Undo replays those rows newest first, so a parent-child
-- row was put back while the couple it points at did not exist yet, and the database refused the whole undo. The
-- person stayed removed and the screen said "Please check what you entered", which told nobody anything.
--
-- The family-shape keys are now deferrable, and an undo holds them to the end of its own transaction. Every row of
-- the batch is back in place before the keys are checked, so the order inside a batch no longer matters. The keys are
-- still checked, and still refuse a genuinely broken family link: only the moment of checking moves.

alter table parent_child alter constraint parent_child_parent_id_fkey deferrable initially immediate;
alter table parent_child alter constraint parent_child_child_id_fkey deferrable initially immediate;
alter table parent_child alter constraint parent_child_union_id_fkey deferrable initially immediate;
alter table unions alter constraint unions_partner1_id_fkey deferrable initially immediate;
alter table unions alter constraint unions_partner2_id_fkey deferrable initially immediate;

create or replace function revert_history_row(h history, p_in_merge boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  pr persons;
  un unions;
  pc parent_child;
begin
  -- Hold the family-shape keys until this undo is finished, so the rows of one batch may come back in any order.
  set constraints parent_child_parent_id_fkey, parent_child_child_id_fkey, parent_child_union_id_fkey,
                  unions_partner1_id_fkey, unions_partner2_id_fkey deferred;
  if h.table_name = 'person_contacts' then
    -- The history holds no value, so a contact cannot come back from it. Only a merge's repoint can be undone,
    -- since that moves a row which still holds its value.
    if not p_in_merge or h.op <> 'update' then
      raise exception 'contact_history_locked' using errcode = 'PT422';
    end if;
    update person_contacts set person_id = (h.before ->> 'person_id')::uuid where id = h.row_id;

  elsif h.table_name = 'persons' then
    if h.op = 'insert' then
      if exists (select 1 from persons where id = h.row_id and claimed_by is not null and claimed_by <> auth.uid())
         or exists (select 1 from person_contacts where person_id = h.row_id)
         or exists (select 1 from comments where person_id = h.row_id) then
        raise exception 'person_in_use' using errcode = 'PT409';
      end if;
      update shares set grantee_person_id = null where grantee_person_id = h.row_id;
      delete from persons where id = h.row_id;
    else
      pr := jsonb_populate_record(null::persons, h.before);
      if h.op = 'update' then
        -- claimed_by is not restored: who a person is belongs to claim_confirm and claim_undo alone.
        update persons set display_name = pr.display_name, name_unknown = pr.name_unknown, note_label = pr.note_label,
          gender = pr.gender, living = pr.living, birth_date = pr.birth_date, death_date = pr.death_date,
          birth_precision = pr.birth_precision, death_precision = pr.death_precision, birth_place = pr.birth_place,
          death_place = pr.death_place, birth_order = pr.birth_order, photo_path = pr.photo_path, notes = pr.notes,
          deleted_at = pr.deleted_at
        where id = h.row_id;
      else
        insert into persons (id, tree_id, display_name, name_unknown, note_label, gender, living, birth_date, death_date,
                             birth_precision, death_precision, birth_place, death_place, birth_order, photo_path, notes,
                             created_by, version, created_at, updated_at, deleted_at)
        values (pr.id, pr.tree_id, pr.display_name, pr.name_unknown, pr.note_label, pr.gender, pr.living, pr.birth_date, pr.death_date,
                pr.birth_precision, pr.death_precision, pr.birth_place, pr.death_place, pr.birth_order, pr.photo_path, pr.notes,
                pr.created_by, pr.version, pr.created_at, pr.updated_at, pr.deleted_at);
      end if;
    end if;

  elsif h.table_name = 'unions' then
    if h.op = 'insert' then
      delete from unions where id = h.row_id;
    else
      un := jsonb_populate_record(null::unions, h.before);
      if h.op = 'update' then
        update unions set partner1_id = un.partner1_id, partner2_id = un.partner2_id, kind = un.kind, status = un.status,
          seq1 = un.seq1, seq2 = un.seq2, start_date = un.start_date, end_date = un.end_date
        where id = h.row_id;
      else
        insert into unions (id, tree_id, partner1_id, partner2_id, kind, status, seq1, seq2, start_date, end_date, version)
        values (un.id, un.tree_id, un.partner1_id, un.partner2_id, un.kind, un.status, un.seq1, un.seq2, un.start_date, un.end_date, un.version);
      end if;
    end if;

  elsif h.table_name = 'parent_child' then
    if h.op = 'insert' then
      delete from parent_child where id = h.row_id;
    else
      pc := jsonb_populate_record(null::parent_child, h.before);
      if h.op = 'update' then
        update parent_child set parent_id = pc.parent_id, child_id = pc.child_id, union_id = pc.union_id, kind = pc.kind where id = h.row_id;
      else
        insert into parent_child (id, tree_id, parent_id, child_id, union_id, kind)
        values (pc.id, pc.tree_id, pc.parent_id, pc.child_id, pc.union_id, pc.kind);
      end if;
    end if;

  else
    raise exception 'cannot_revert' using errcode = 'PT422';
  end if;
end $$;
