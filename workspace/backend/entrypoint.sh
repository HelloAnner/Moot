#!/bin/sh
set -e

# We intentionally do NOT use --limit-concurrency: uvicorn's 503s for
# that limit are sent before the Starlette CORS middleware runs, so
# browsers see them as CORS errors instead of clean 503s. Back-pressure
# is handled by pool_timeout in database.py.
# Invitation URLs contain single-use credentials.
exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" --no-access-log \
    --workers "${WEB_CONCURRENCY:-2}"
