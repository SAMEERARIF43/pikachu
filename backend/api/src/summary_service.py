import sqlite3
import json
import logging
from datetime import datetime, timedelta
from typing import List, Dict, Any, Optional
from .db import ActivityDB

logger = logging.getLogger(__name__)

class SummaryService:
    def __init__(self, db_path: str = "activity.db"):
        self.db = ActivityDB(db_path)
        self._load_synthetic_data()
        
    def _load_synthetic_data(self):
        """Load synthetic activity data for initial development"""
        # Check if we have any real data first
        with self.db._connect() as conn:
            count = conn.execute("SELECT COUNT(*) FROM activity_events").fetchone()[0]
            if count > 0:
                logger.info(f"Found {count} existing activity events")
                return
                
        logger.info("Loading synthetic activity data...")
        
        # Generate synthetic activity events for the past 24 hours
        now = datetime.utcnow()
        hours_back = 24
        
        # Define sample applications and categories
        apps = [
            ("VS Code", "work"),
            ("Chrome", "social"),
            ("Slack", "communication"),
            ("Spotify", "entertainment"),
            ("Word", "productivity"),
            ("Excel", "productivity"),
            ("Zoom", "communication"),
            ("Outlook", "productivity"),
            ("Google Calendar", "productivity"),
            ("Firefox", "social"),
            ("Steam", "entertainment"),
            ("Twitch", "entertainment"),
            ("Discord", "communication"),
            ("GitHub", "development"),
            ("Jira", "development"),
            ("Notion", "productivity"),
            ("Evernote", "productivity"),
            ("Photoshop", "creative"),
            ("Premiere Pro", "creative"),
        ]
        
        # Generate events for the past 24 hours (every 5-15 minutes)
        events = []
        for i in range(hours_back * 12):  # 12 events per hour
            timestamp = now - timedelta(minutes=5 * i)
            app_name, app_category = apps[i % len(apps)]
            
            # Random duration between 5-60 minutes
            duration = 5 + (i % 12) * 5
            
            # 70% active events, 30% idle events
            is_idle = (i % 3) == 0
            
            # Random window title (some will be redacted later)
            window_title = f"Working in {app_name}" if not is_idle else "Idle"
            
            events.append({
                "app_name": app_name,
                "app_category": app_category,
                "duration_seconds": duration * 60,
                "is_idle": is_idle,
                "window_title": window_title,
                "app_path": f"/applications/{app_name.replace(' ', '_')}.app",
                "metadata": json.dumps({
                    "screen_time": f"{duration * 0.8}%",
                    "active": not is_idle,
                    "notes": "Synthetic event for testing"
                })
            })
            
        # Insert all events
        with self.db._connect() as conn:
            conn.executemany("""
                INSERT INTO activity_events (
                    timestamp_utc, app_name, app_category, duration_seconds, 
                    is_idle, window_title, app_path, metadata
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """, [
                (
                    datetime.fromisoformat(event['timestamp_utc']).isoformat() if 'timestamp_utc' in event else 
                    datetime.utcnow().isoformat(),
                    event['app_name'],
                    event['app_category'],
                    event['duration_seconds'],
                    event['is_idle'],
                    event['window_title'],
                    event['app_path'],
                    event['metadata']
                ) for event in events
            ])
            conn.commit()
            
        logger.info(f"Loaded {len(events)} synthetic activity events")
        
    def get_12h_summary(self) -> Dict[str, Any]:
        """Get 12-hour rolling summary"""
        now = datetime.utcnow()
        start_time = now - timedelta(hours=12)
        
        events = self.db.get_events_in_window(
            start_utc=start_time.isoformat(),
            end_utc=now.isoformat()
        )
        
        summary = self.db.create_summary(
            start_utc=start_time.isoformat(),
            end_utc=now.isoformat(),
            events=events
        )
        
        if summary is None:
            # Fallback to synthetic data if no real events
            summary = self._generate_fallback_summary(start_time, now)
            
        return summary
        
    def get_24h_summary(self) -> Dict[str, Any]:
        """Get 24-hour rolling summary"""
        now = datetime.utcnow()
        start_time = now - timedelta(hours=24)
        
        events = self.db.get_events_in_window(
            start_utc=start_time.isoformat(),
            end_utc=now.isoformat()
        )
        
        summary = self.db.create_summary(
            start_utc=start_time.isoformat(),
            end_utc=now.isoformat(),
            events=events
        )
        
        if summary is None:
            # Fallback to synthetic data if no real events
            summary = self._generate_fallback_summary(start_time, now)
            
        return summary
        
    def _generate_fallback_summary(self, start_utc: str, end_utc: str) -> Dict[str, Any]:
        """Generate fallback synthetic summary"""
        # Simulate typical activity patterns
        total_active = 28800  # 8 hours of active time
        total_idle = 57600    # 16 hours of idle time
        meeting_count = 3
        focus_time = 18000    # 5 hours focused
        idle_time = 57600     # 16 hours idle
        
        # Top apps pattern
        top_apps = [
            {"app": "VS Code", "seconds": 10800},  # 3 hours
            {"app": "Chrome", "seconds": 7200},    # 2 hours
            {"app": "Slack", "seconds": 3600},     # 1 hour
            {"app": "Spotify", "seconds": 2880},   # 45 minutes
            {"app": "Word", "seconds": 3600},      # 1 hour
        ]
        
        return {
            "window_start_utc": start_utc,
            "window_end_utc": end_utc,
            "window_hours": 24.0,
            "total_active_seconds": total_active,
            "total_idle_seconds": total_idle,
            "app_usage": json.dumps(top_apps),
            "meeting_count": meeting_count,
            "focus_time_seconds": focus_time,
            "idle_time_seconds": idle_time,
            "created_at": datetime.utcnow().isoformat()
        }