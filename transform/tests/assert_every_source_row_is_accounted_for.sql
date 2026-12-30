-- Reconciliation: every row of the latest raw snapshot must end up either as a
-- valid transaction or in dq_rejected_rows. Returns a row if any went missing.
with raw_rows as (
    select count(*) as n from {{ source('notion', 'notion_expenses') }}
    where _batch_id = (select max(_batch_id) from {{ source('notion', 'notion_expenses') }})
    union all
    select count(*) from {{ source('notion', 'notion_incomes') }}
    where _batch_id = (select max(_batch_id) from {{ source('notion', 'notion_incomes') }})
),

accounted as (
    select count(*) as n from {{ ref('int_notion__transactions') }} where rejection_reason is null
    union all
    select count(*) from {{ ref('dq_rejected_rows') }}
)

select (select sum(n) from raw_rows) as raw_count, (select sum(n) from accounted) as accounted_count
where raw_count != accounted_count
