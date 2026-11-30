-- Let members move an item to another freezer. The composite foreign key on (freezer_id, household_id)
-- only matches freezers in the item's own household, and household_id stays read-only.
grant update (freezer_id) on public.items to authenticated;
