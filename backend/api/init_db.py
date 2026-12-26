"""Initialize a separate legacy activity database without seeding any records."""

from pathlib import Path

from src.db import ActivityDB

if __name__ == "__main__":
    ActivityDB(str(Path(__file__).with_name("activity.db")))
