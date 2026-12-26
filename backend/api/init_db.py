#!/usr/bin/env python3
import sqlite3
import os

def init_database():
    """Initialize the activity database"""
    db_path = os.path.join(os.path.dirname(__file__), "activity.db")
    
    conn = sqlite3.connect(db_path)
    cursor = conn.cursor()
    
    # Create tables
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS activity_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp_utc TEXT NOT NULL,
            app_name TEXT NOT NULL,
            app_category TEXT,
            duration_seconds INTEGER NOT NULL,
            is_idle BOOLEAN NOT NULL DEFAULT 0,
            window_title TEXT,
            app_path TEXT,
            metadata TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
    """)
    
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS activity_summaries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            window_start_utc TEXT NOT NULL,
            window_end_utc TEXT NOT NULL,
            window_hours REAL NOT NULL,
            total_active_seconds INTEGER NOT NULL,
            total_idle_seconds INTEGER NOT NULL,
            app_usage TEXT,
            meeting_count INTEGER NOT NULL,
            focus_time_seconds INTEGER,
            idle_time_seconds INTEGER,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
    """)
    
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS consent_settings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            consent_enabled BOOLEAN NOT NULL DEFAULT 0,
            consent_consent_gated BOOLEAN NOT NULL DEFAULT 0,
            window_title_redaction BOOLEAN NOT NULL DEFAULT 0,
            excluded_apps TEXT,
            retention_days INTEGER NOT NULL DEFAULT 14,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
    """)
    
    # Create indexes
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_events_timestamp ON activity_events(timestamp_utc)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_summaries_window ON activity_summaries(window_start_utc, window_end_utc)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_consent_enabled ON consent_settings(consent_enabled)")
    
    # Insert initial consent settings
    cursor.execute("""
        INSERT OR IGNORE INTO consent_settings 
        (consent_enabled, consent_consent_gated, window_title_redaction, excluded_apps, retention_days)
        VALUES (0, 0, 0, '[]', 14)
    """)
    
    conn.commit()
    conn.close()
    print(f"Database initialized at {db_path}")

if __name__ == "__main__":
    init_database()