"""Loopback only. No Worker, database or Simulator required."""
import errno
from pathlib import Path
import socket
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from check_p15_owner import wait_for_port


class OwnerPort(unittest.TestCase):
    def test_listener_remains_exclusive(self):
        with socket.create_server(('127.0.0.1', 0)) as server:
            address = server.getsockname()
            with self.assertRaises(OSError) as caught:
                wait_for_port(address[1], timeout=0.05)
            self.assertEqual(caught.exception.errno, errno.EADDRINUSE)
            server.settimeout(2)
            with socket.create_connection(address, timeout=2) as client:
                with server.accept()[0] as peer:
                    peer.sendall(b'x')
                self.assertEqual(client.recv(1), b'x')

    def test_server_closes_first_then_next_owner_can_bind(self):
        with socket.create_server(('127.0.0.1', 0)) as server:
            address = server.getsockname()
            with socket.create_connection(address, timeout=2) as client:
                server.accept()[0].close()
                self.assertEqual(client.recv(1), b'')
        wait_for_port(address[1])
        with socket.socket() as next_owner:
            next_owner.bind(address)


if __name__ == '__main__':
    unittest.main()
