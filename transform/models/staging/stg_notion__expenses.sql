-- One row per expense in the latest Notion snapshot, typed but not yet filtered.
with latest as (
    select * from {{ source('notion', 'notion_expenses') }}
    where _batch_id = (select max(_batch_id) from {{ source('notion', 'notion_expenses') }})
)

select
    _batch_id                         as batch_id,
    _source_file                      as source_file,
    _source_row                       as source_row,
    nullif(trim(expense), '')         as description,
    {{ parse_money('amount') }}       as amount,
    {{ parse_notion_date('date') }}   as transaction_date,
    {{ strip_notion_link('budget') }} as category,
    amount                            as amount_raw,
    date                              as date_raw
from latest
