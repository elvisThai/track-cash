-- The single source of truth for transactions: valid Notion rows, overlaid
-- with edits and deletes made in the web app, plus transactions created there.
with notion as (
    select * from {{ ref('int_notion__transactions') }}
    where rejection_reason is null
),

app as (
    select * from {{ ref('int_app__latest_events') }}
),

notion_untouched as (
    select
        n.transaction_id, n.type, n.transaction_date, n.amount, n.description, n.category,
        null::varchar as notes,
        'notion' as source,
        false as is_edited,
        null::timestamp as updated_at
    from notion n
    anti join app a using (transaction_id)
),

app_current as (
    select
        a.transaction_id, a.type, a.transaction_date, a.amount, a.description, a.category, a.notes,
        case when n.transaction_id is null then 'app' else 'notion' end as source,
        n.transaction_id is not null as is_edited,
        a.event_at as updated_at
    from app a
    left join notion n using (transaction_id)
    where a.op = 'upsert'
)

select
    *,
    date_trunc('month', transaction_date)::date as transaction_month,
    case when type = 'income' then amount else -amount end as signed_amount
from (
    select * from notion_untouched
    union all
    select * from app_current
)
