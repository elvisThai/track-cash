-- Changes made in the web app, read live from its append-only JSONL log.
-- Each line is an upsert or delete of one transaction.
select
    event_id,
    event_at,
    op,
    transaction_id,
    type,
    transaction_date,
    abs(amount)::decimal(12, 2) as amount,
    nullif(trim(description), '') as description,
    nullif(trim(category), '') as category,
    nullif(trim(notes), '') as notes
from read_json(
    '{{ env_var("TRACK_CASH_APP_EVENTS") | replace("'", "''") }}',
    format = 'newline_delimited',
    columns = {
        event_id: 'VARCHAR',
        event_at: 'TIMESTAMP',
        op: 'VARCHAR',
        transaction_id: 'VARCHAR',
        type: 'VARCHAR',
        transaction_date: 'DATE',
        amount: 'DOUBLE',
        description: 'VARCHAR',
        category: 'VARCHAR',
        notes: 'VARCHAR'
    }
)
