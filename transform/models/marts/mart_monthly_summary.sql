-- Income, spending and savings per calendar month.
select
    transaction_month                                              as month,
    sum(amount) filter (where type = 'income')                     as income,
    sum(amount) filter (where type = 'expense')                    as expenses,
    coalesce(income, 0) - coalesce(expenses, 0)                    as net,
    round(net / nullif(income, 0), 4)                              as savings_rate,
    count(*) filter (where type = 'income')                        as income_count,
    count(*) filter (where type = 'expense')                       as expense_count
from {{ ref('fct_transactions') }}
group by all
order by month
