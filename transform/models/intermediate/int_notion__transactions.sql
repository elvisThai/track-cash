-- Expenses and incomes in one shape, with a stable id and a validation verdict.
--
-- Notion exports carry no row ids, so the id is a hash of the row's content plus
-- its occurrence number among identical rows. Two genuinely identical purchases
-- (same day, amount and description) therefore stay two transactions, and ids
-- survive re-exports as long as the row itself is unchanged.
with unioned as (
    select 'expense' as type, * from {{ ref('stg_notion__expenses') }}
    union all by name
    select 'income' as type, * from {{ ref('stg_notion__incomes') }}
),

validated as (
    select
        *,
        case
            when description is null and nullif(trim(amount_raw), '') is null then 'empty row'
            when transaction_date is null then 'missing or unreadable date'
            when amount is null then 'missing or unreadable amount'
        end as rejection_reason
    from unioned
)

select
    left(md5(concat_ws('|',
        type, transaction_date, amount, lower(coalesce(description, '')),
        row_number() over (
            partition by type, transaction_date, amount, lower(coalesce(description, ''))
            order by source_row
        )
    )), 16) as transaction_id,
    type,
    transaction_date,
    amount,
    coalesce(description, '(no description)') as description,
    category,
    rejection_reason,
    batch_id,
    source_file,
    source_row,
    amount_raw,
    date_raw
from validated
