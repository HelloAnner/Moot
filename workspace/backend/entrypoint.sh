#!/bin/sh
set -e

# We intentionally do NOT use --limit-concurrency: uvicorn's 503s for
# that limit are sent before the Starlette CORS middleware runs, so
# browsers see them as CORS errors instead of clean 503s. Back-pressure
# is handled by pool_timeout in database.py.
set --
if [ "${LOCAL_AUTH:-0}" = "1" ]; then
    set -- --no-access-log
fi
exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" "$@" \
    --workers "${WEB_CONCURRENCY:-2}"
