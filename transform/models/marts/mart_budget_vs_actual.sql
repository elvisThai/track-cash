-- Spending against each category's monthly budget, for every month with activity.
with months as (
    select distinct transaction_month as month from {{ ref('fct_transactions') }}
),

spent as (
    select transaction_month as month, category, sum(amount) as spent
    from {{ ref('fct_transactions') }}
    where type = 'expense'
    group by all
)

select
    m.month,
    b.category,
    b.monthly_budget,
    coalesce(s.spent, 0)                                     as spent,
    b.monthly_budget - coalesce(s.spent, 0)                  as remaining,
    round(coalesce(s.spent, 0) / nullif(b.monthly_budget, 0), 4) as utilization
from months m
cross join {{ ref('stg_notion__budgets') }} b
left join spent s on s.month = m.month and s.category = b.category
where b.monthly_budget is not null
order by m.month, b.category
