-- The current state of every transaction touched in the web app: its most
-- recent event wins (event-sourcing / CDC-style merge).
select *
from {{ ref('stg_app__events') }}
qualify row_number() over (partition by transaction_id order by event_at desc, event_id desc) = 1
