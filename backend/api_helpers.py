from __future__ import annotations

from datetime import date, datetime
from typing import Any, NoReturn

from fastapi import HTTPException
from fastapi.responses import JSONResponse


def ok(data: Any, status_code: int = 200):
    return JSONResponse(status_code=status_code, content={"ok": True, "data": data})


def bad(message: str, status_code: int = 400, fields: dict[str, str] | None = None) -> NoReturn:
    detail: dict[str, Any] = {"error": message}
    if fields:
        detail["fields"] = fields
    raise HTTPException(status_code=status_code, detail=detail)


def iso_date(value: Any, field: str = "Date") -> date:
    try:
        return date.fromisoformat(str(value))
    except (TypeError, ValueError):
        bad(f"{field} must be a valid YYYY-MM-DD date.", fields={field: "Invalid date."})


def validate_date_range(from_value: str | None, to_value: str | None):
    if from_value and to_value:
        range_from = iso_date(from_value, "Start date")
        range_to = iso_date(to_value, "End date")
        if range_from > range_to:
            bad("Start date cannot be after end date.", fields={"from": "Start date cannot be after end date."})


def dt(value: datetime | None) -> str | None:
    return value.isoformat() if value else None
