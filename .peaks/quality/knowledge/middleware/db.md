kind: middleware

# Database

## Query keywords

- profile by id
- profile list by updated time
- duplicate display name

## Indexes

- profiles(id) primary
- profiles(display_name) unique
- profiles(updated_at)

## Notes

Read-only query suggestions may be parameterized; no statement is executed by
the quality lane.
