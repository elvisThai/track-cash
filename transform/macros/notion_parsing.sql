{# Helpers for the formats Notion uses in CSV exports. #}

{# "$1,234.56" -> 1234.56. Returns NULL when nothing numeric is left ("", "TBD"). #}
{% macro parse_money(column) -%}
    abs(try_cast(nullif(regexp_replace({{ column }}, '[^0-9.]', '', 'g'), '') as decimal(12, 2)))
{%- endmacro %}

{# "January 4, 2026", or a range "January 4, 2026 → January 6, 2026" (keeps the start). #}
{% macro parse_notion_date(column) -%}
    try_strptime(
        trim(split_part({{ column }}, '→', 1)),
        ['%B %d, %Y', '%B %d, %Y %I:%M %p', '%Y-%m-%d', '%Y/%m/%d', '%m/%d/%Y']
    )::date
{%- endmacro %}

{# Relations export as "Groceries (Path/To/Groceries%20abc123.md)"; keep the first name. #}
{% macro strip_notion_link(column) -%}
    nullif(trim(split_part(
        regexp_replace({{ column }}, '\s*\((https?://[^)]*|[^)]*\.(md|csv))\)', '', 'g'),
        ',', 1)), '')
{%- endmacro %}
