"""Use a real loopback socket so streaming and disconnects aren't buffered by ASGI mocks."""

import socket
import time
from contextlib import contextmanager
from threading import Thread

import httpx
import pytest
import uvicorn


@pytest.fixture
def serve():
    @contextmanager
    def start(app, token):
        config = uvicorn.Config(
            app,
            access_log=False,
            log_config=None,
            lifespan="off",
            ws="none",
            timeout_graceful_shutdown=2,
        )
        server = uvicorn.Server(config)
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            port = listener.getsockname()[1]
            thread = Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
            thread.start()
            try:
                deadline = time.monotonic() + 10
                while not server.started:
                    assert thread.is_alive() and time.monotonic() < deadline
                    time.sleep(0.01)
                with httpx.Client(
                    base_url=f"http://127.0.0.1:{port}",
                    trust_env=False,
                    timeout=30,
                    headers={"Authorization": f"Bearer {token}"},
                ) as client:
                    yield client
            finally:
                server.should_exit = True
                thread.join(timeout=5)
                assert not thread.is_alive()
                app.state.db.engine.dispose()

    return start
