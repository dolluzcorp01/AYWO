-- "This text is not for me" (0052) stopped SOS texts to a number for good: nobody could add it again, and nothing
-- could undo it. An elder who tapped it by mistake was cut off from the family's SOS for ever. Now the owner of the
-- number, signed in to AYWO with it (so it is surely theirs), can see that and turn SOS texts back on.

-- Is my own number one that asked not to get SOS texts?
create function sos_my_number_stopped() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from sos_number_stops s where s.phone = my_verified_phone())
$$;

-- Turn SOS texts back on for my own number. Families can add it again; the ones who had it are not re-added.
create function sos_my_number_resume() returns boolean
language plpgsql security definer set search_path = public as $$
declare mine text := my_verified_phone();
begin
  if auth.uid() is null or mine is null then raise exception 'not_allowed' using errcode = 'PT403'; end if;
  delete from sos_number_stops where phone = mine;
  return found;
end $$;

revoke all on function sos_my_number_stopped(), sos_my_number_resume() from public, anon;
grant execute on function sos_my_number_stopped(), sos_my_number_resume() to authenticated;
