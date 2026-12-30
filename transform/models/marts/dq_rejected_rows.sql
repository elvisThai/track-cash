-- Source rows that failed validation, with the original text and where it came from,
-- so they can be fixed in Notion rather than silently dropped.
select
    rejection_reason, type, source_file, source_row, description, date_raw, amount_raw, batch_id
from {{ ref('int_notion__transactions') }}
where rejection_reason is not null
