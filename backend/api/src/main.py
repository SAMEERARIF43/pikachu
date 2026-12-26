import uvicorn
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from typing import Dict, Any
import logging
import sys
import os

# Add src to path
sys.path.insert(0, os.path.join(os.path.dirname(__file__), 'src'))

from .db import ActivityDB
from .summary_service import SummaryService

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Pikachu Activity API", version="0.1.0")
db = ActivityDB()
summary_service = SummaryService()

class SummaryResponse(BaseModel):
    window_start_utc: str
    window_end_utc: str
    window_hours: float
    total_active_seconds: int
    total_idle_seconds: int
    app_usage: str  # JSON string
    meeting_count: int
    focus_time_seconds: int
    idle_time_seconds: int
    created_at: str

@app.get("/api/activity/12h-summary", response_model=SummaryResponse)
def get_12h_summary():
    """Get 12-hour activity summary"""
    try:
        summary = summary_service.get_12h_summary()
        return SummaryResponse(**summary)
    except Exception as e:
        logger.error(f"Error getting 12h summary: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/activity/24h-summary", response_model=SummaryResponse)
def get_24h_summary():
    """Get 24-hour activity summary"""
    try:
        summary = summary_service.get_24h_summary()
        return SummaryResponse(**summary)
    except Exception as e:
        logger.error(f"Error getting 24h summary: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/activity/consent", response_model=Dict[str, Any])
def get_consent_settings():
    """Get current consent settings"""
    try:
        settings = db.get_consent_settings()
        return settings
    except Exception as e:
        logger.error(f"Error getting consent settings: {e}")
        raise HTTPException(status_code=500, detail=str(e))

if __name__ == "__main__":
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)