{% test row_count_is_zero(model) %}
select * from {{ model }}
{% endtest %}
