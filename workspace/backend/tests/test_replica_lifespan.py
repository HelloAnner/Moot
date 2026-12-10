"""HTTP replicas retain initialization without starting duplicate schedulers."""
import asyncio

import pytest
import app.main as main
import app.database as database


@pytest.mark.parametrize('enabled', [None, 'false', 'true'])
def test_replica_lifespan(monkeypatch, enabled):
    if enabled is None:
        monkeypatch.delenv('BACKGROUND_JOBS_ENABLED', raising=False)
    else:
        monkeypatch.setenv('BACKGROUND_JOBS_ENABLED', enabled)
    monkeypatch.setenv('THREADPOOL_TOKENS', '6')
    monkeypatch.setattr(database, '_is_sqlite', False)
    started, cancelled = [], []

    async def job(name):
        started.append(name)
        try:
            await asyncio.Event().wait()
        finally:
            cancelled.append(name)

    monkeypatch.setattr(main, '_timer_loop', lambda: job('timer'))

    async def run():
        import anyio.to_thread
        async with main.lifespan(main.app):
            await asyncio.sleep(0)
            assert anyio.to_thread.current_default_thread_limiter().total_tokens == 6
            assert sorted(started) == ([] if enabled == 'false' else ['timer'])
        assert sorted(cancelled) == sorted(started)

    asyncio.run(run())
