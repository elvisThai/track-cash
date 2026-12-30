-- Monthly spending limit per category, from the latest Notion snapshot.
with latest as (
    select * from {{ source('notion', 'notion_budgets') }}
    where _batch_id = (select max(_batch_id) from {{ source('notion', 'notion_budgets') }})
)

select
    trim(categories)                    as category,
    {{ parse_money('monthly_budget') }} as monthly_budget
from latest
where nullif(trim(categories), '') is not null
