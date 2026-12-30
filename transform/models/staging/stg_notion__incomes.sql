-- One row per income entry in the latest Notion snapshot. Notion's "Type"
-- column (Salary, Side income, ...) is the income category.
with latest as (
    select * from {{ source('notion', 'notion_incomes') }}
    where _batch_id = (select max(_batch_id) from {{ source('notion', 'notion_incomes') }})
)

select
    _batch_id                       as batch_id,
    _source_file                    as source_file,
    _source_row                     as source_row,
    nullif(trim(income), '')        as description,
    {{ parse_money('amount') }}     as amount,
    {{ parse_notion_date('date') }} as transaction_date,
    {{ strip_notion_link('type') }} as category,
    amount                          as amount_raw,
    date                            as date_raw
from latest
