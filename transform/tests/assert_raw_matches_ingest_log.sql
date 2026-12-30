-- Every load recorded in raw._ingest_log must have exactly that many rows in raw.
with logged as (
    select batch_id, entity, row_count from {{ source('notion', '_ingest_log') }}
),

actual as (
    select _batch_id as batch_id, 'expenses' as entity, count(*) as n from {{ source('notion', 'notion_expenses') }} group by 1
    union all
    select _batch_id, 'incomes', count(*) from {{ source('notion', 'notion_incomes') }} group by 1
    union all
    select _batch_id, 'budgets', count(*) from {{ source('notion', 'notion_budgets') }} group by 1
)

select l.*, coalesce(a.n, 0) as actual_rows
from logged l
left join actual a using (batch_id, entity)
where l.row_count != coalesce(a.n, 0)
