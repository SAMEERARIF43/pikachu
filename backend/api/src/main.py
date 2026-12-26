"""Uvicorn entry point using the same authenticated API as the worker clients."""

from .api import create_app

app = create_app()
