# Phase 3 — 12h & 24h Activity Summary Core (Synthetic Data First)

## Done
- [x] Phase 1 completed successfully (git branch, commit, frontend component, package.json update, verification)
- [x] Phase 2 completed successfully (backend environment verified with Python 3.14.4, venv created, deps installed, pytest passes)

## Next
- [x] Design SQLite schema for activity_events, activity_summaries, consent_settings
- [x] Implement backend service/endpoint for 12h/24h aggregation
- [x] Wire ActivityPanel.tsx to read 12h/24h endpoints/fixtures

## Schema Design
I will create a SQLite database with three main tables:

1. `activity_events` - Records individual activity events
2. `activity_summaries` - Precomputed rolling summaries (12h/24h)
3. `consent_settings` - Privacy controls and configuration

### Table: activity_events
| Column | Type | Description |
|--------|------|-------------|
| id | INTEGER PRIMARY KEY AUTOINCREMENT | Unique event ID |
| timestamp_utc | DATETIME | UTC timestamp of event |
| app_name | TEXT | Name of active application |
| app_category | TEXT | Category of application (work, social, utility, etc.) |
| duration_seconds | INTEGER | Duration of event in seconds |
| is_idle | BOOLEAN | Whether this is an idle event |
| window_title | TEXT | Optional window title (may be redacted) |
| app_path | TEXT | Optional application path |
| metadata | TEXT | JSON blob for additional context |

### Table: activity_summaries
| Column | Type | Description |
|--------|------|-------------|
| id | INTEGER PRIMARY KEY AUTOINCREMENT | Unique summary ID |
| window_start_utc | DATETIME | Start of rolling window (UTC) |
| window_end_utc | DATETIME | End of rolling window (UTC) |
| window_hours | REAL | Total duration in hours (e.g., 12.0 or 24.0) |
| total_active_seconds | INTEGER | Total active (non-idle) time |
| total_idle_seconds | INTEGER | Total idle time |
| app_usage | TEXT | JSON array of top apps with usage stats |
| meeting_count | INTEGER | Number of detected meetings |
| focus_time_seconds | INTEGER | Time spent in focused applications |
| idle_time_seconds | INTEGER | Time spent idle |
| created_at | DATETIME | When summary was generated |

### Table: consent_settings
| Column | Type | Description |
|--------|------|-------------|
| id | INTEGER PRIMARY KEY AUTOINCREMENT | Unique setting ID |
| consent_enabled | BOOLEAN | Whether activity tracking is enabled |
| consent_consent_gated | BOOLEAN | Explicit user consent given (required for tracking) |
| window_title_redaction | BOOLEAN | Whether to redact window titles in summaries |
| excluded_apps | TEXT | JSON array of application names to exclude from tracking |
| retention_days | INTEGER | How long to keep activity data |
| created_at | DATETIME | When settings were created |
| updated_at | DATETIME | When settings were last updated |

## Implementation Plan
1. Create SQLite schema with proper constraints and indexes
2. Implement backend service that:
   - Aggregates rolling 12-hour and 24-hour windows from SQLite
   - Computes structured stats (top apps, focus time, idle time, meeting count)
   - Generates summary digest string using synthetic/mock data behind feature flag
3. Add feature flag for synthetic data in backend
4. Wire ActivityPanel.tsx to read 12h/24h endpoints/fixtures

## Security & Privacy Controls
- Hard consent gate: tracking disabled by default, requires explicit enable
- Optional window-title redaction in consent settings
- Excluded apps list for privacy control
- Synthetic data behind feature flag for initial development

## Next Steps
- Create database initialization script
- Implement backend aggregation service
- Add feature flag for synthetic data
- Wire frontend to consume 12h/24h endpoints