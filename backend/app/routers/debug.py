"""Debug logging endpoint - writes frontend logs to a file."""
import os
from datetime import datetime
from pathlib import Path
from fastapi import APIRouter, Request

router = APIRouter(prefix="/api/debug", tags=["debug"])

# Log file location
LOG_DIR = Path(__file__).parent.parent.parent / "logs"
LOG_DIR.mkdir(exist_ok=True)
LOG_FILE = LOG_DIR / "frontend.log"


@router.post("/log")
async def log_message(request: Request):
    """Receive log messages from frontend and write to file."""
    try:
        data = await request.json()
        level = data.get("level", "INFO")
        source = data.get("source", "unknown")
        message = data.get("message", "")
        details = data.get("details", {})

        timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]

        log_line = f"[{timestamp}] [{level}] [{source}] {message}"
        if details:
            log_line += f" | {details}"
        log_line += "\n"

        with open(LOG_FILE, "a", encoding="utf-8") as f:
            f.write(log_line)

        return {"status": "ok"}
    except Exception as e:
        return {"status": "error", "error": str(e)}


@router.delete("/log")
async def clear_log():
    """Clear the log file."""
    try:
        with open(LOG_FILE, "w", encoding="utf-8") as f:
            f.write(f"--- Log cleared at {datetime.now().isoformat()} ---\n")
        return {"status": "ok"}
    except Exception as e:
        return {"status": "error", "error": str(e)}


@router.get("/log")
async def get_log(lines: int = 100):
    """Get recent log lines."""
    try:
        if not LOG_FILE.exists():
            return {"lines": []}

        with open(LOG_FILE, "r", encoding="utf-8") as f:
            all_lines = f.readlines()

        return {"lines": all_lines[-lines:]}
    except Exception as e:
        return {"status": "error", "error": str(e)}
