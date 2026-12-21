import os
import time

import pytest

from app import standalone


def test_read_parent_pid_accepts_positive_integer():
    assert standalone.read_parent_pid({standalone.PARENT_PID_ENV: "1234"}) == 1234


def test_read_parent_pid_rejects_missing_invalid_and_nonpositive_values():
    for value in (None, "", "abc", "0", "-1"):
        environ = {} if value is None else {standalone.PARENT_PID_ENV: value}
        assert standalone.read_parent_pid(environ) is None


def test_parent_alive_sees_current_process():
    assert standalone.parent_alive(os.getpid()) is True


@pytest.mark.skipif(os.name == "nt", reason="POSIX kill(2) rejects PIDs too large for C long")
def test_parent_alive_treats_unrepresentable_pid_as_dead():
    assert standalone.parent_alive(10**20) is False


def test_parent_watchdog_requests_shutdown_for_unrepresentable_parent_pid():
    class FakeServer:
        should_exit = False

    server = FakeServer()
    thread = standalone.start_parent_watchdog(server, 10**20, interval=0.01)
    assert thread is not None
    thread.join(timeout=1)
    assert server.should_exit is True


def test_parent_watchdog_requests_shutdown_when_parent_disappears(monkeypatch):
    class FakeServer:
        should_exit = False

    server = FakeServer()
    monkeypatch.setattr(standalone, "parent_alive", lambda _pid: False)
    thread = standalone.start_parent_watchdog(server, 12345, interval=0.01)
    assert thread is not None
    thread.join(timeout=1)
    assert server.should_exit is True


def test_parent_watchdog_watches_while_parent_is_alive(monkeypatch):
    class FakeServer:
        should_exit = False

    server = FakeServer()
    monkeypatch.setattr(standalone, "parent_alive", lambda _pid: True)
    thread = standalone.start_parent_watchdog(server, 12345, interval=0.01)
    assert thread is not None
    time.sleep(0.03)
    assert server.should_exit is False
    assert thread.is_alive()
    server.should_exit = True
    thread.join(timeout=1)


def test_parent_watchdog_requests_shutdown_when_bootloader_parent_changes(monkeypatch):
    class FakeServer:
        should_exit = False

    server = FakeServer()
    monkeypatch.setattr(standalone, "parent_alive", lambda _pid: True)
    monkeypatch.setattr(standalone.os, "getppid", lambda: 1)
    thread = standalone.start_parent_watchdog(server, 12345, interval=0.01, launcher_pid=999)
    assert thread is not None
    thread.join(timeout=1)
    assert server.should_exit is True


def test_parse_args_rejects_out_of_range_port(capsys):
    try:
        standalone.parse_args(["--port", "65536"])
    except SystemExit as exc:
        assert exc.code == 2
    else:
        raise AssertionError("parse_args must reject out-of-range ports")
    assert "--port must be between 1 and 65535" in capsys.readouterr().err
