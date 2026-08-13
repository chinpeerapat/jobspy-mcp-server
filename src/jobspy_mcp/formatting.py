"""Shape JobSpy DataFrames into compact, model-friendly JSON.

A raw JobSpy row has ~28 columns including full markdown descriptions and
company metadata. Returning that verbatim for 15 jobs can exceed 50k tokens,
so we project onto a compact subset and truncate descriptions.
"""

from __future__ import annotations

import math
from typing import Any

import pandas as pd

DESCRIPTION_MAX_CHARS = 1500

COMPACT_COLUMNS = [
    "id",
    "site",
    "title",
    "company",
    "location",
    "date_posted",
    "job_type",
    "is_remote",
    "job_url",
]

# Useful follow-up fields, included only when the scraper populated them.
OPTIONAL_COLUMNS = ["job_url_direct", "company_url", "emails"]


def _clean(value: Any) -> Any:
    """Convert pandas NaN/NaT and numpy scalars to JSON-safe values."""
    if value is None:
        return None
    if isinstance(value, float) and math.isnan(value):
        return None
    if pd.isna(value):
        return None
    if hasattr(value, "item"):  # numpy scalar
        return value.item()
    return str(value) if not isinstance(value, (str, int, float, bool)) else value


def _format_salary(row: pd.Series) -> str | None:
    min_amount = _clean(row.get("min_amount"))
    max_amount = _clean(row.get("max_amount"))
    if min_amount is None and max_amount is None:
        return None
    currency = _clean(row.get("currency")) or "USD"
    interval = _clean(row.get("interval")) or "yearly"

    def fmt(amount: Any) -> str:
        return f"{amount:,.0f}" if isinstance(amount, (int, float)) else str(amount)

    if min_amount is not None and max_amount is not None:
        amount_str = f"{fmt(min_amount)}-{fmt(max_amount)}"
    else:
        amount_str = fmt(min_amount if min_amount is not None else max_amount)
    return f"{currency} {amount_str} {interval}"


def jobs_to_records(
    jobs_df: pd.DataFrame, include_description: bool = False
) -> list[dict[str, Any]]:
    """Project a JobSpy DataFrame onto a compact list of job dicts."""
    records: list[dict[str, Any]] = []
    for _, row in jobs_df.iterrows():
        record = {col: _clean(row.get(col)) for col in COMPACT_COLUMNS}
        record["salary"] = _format_salary(row)
        for col in OPTIONAL_COLUMNS:
            value = _clean(row.get(col))
            if value is not None:
                record[col] = value
        if include_description:
            description = _clean(row.get("description"))
            if isinstance(description, str) and len(description) > DESCRIPTION_MAX_CHARS:
                description = description[:DESCRIPTION_MAX_CHARS] + " …[truncated]"
            record["description"] = description
        records.append(record)
    return records
