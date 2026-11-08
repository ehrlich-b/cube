"""Verify the exact-host rule without running the aggregate suite three times."""
import os
from pathlib import Path
import runpy
import socket
from unittest.mock import patch

script = Path(__file__).with_name('strategies_kernel_gate.py')
assert os.geteuid() != 0
for host, expected in [('forge', 75), ('forge2-vm', 0), ('rig', 0)]:
    with patch('socket.gethostname', return_value=host), patch('subprocess.call', return_value=0) as run:
        try:
            runpy.run_path(str(script), run_name='__main__')
        except SystemExit as result:
            assert result.code == expected, (host, result.code)
        else:
            raise AssertionError('Missing exit status')
        if host == 'forge':
            run.assert_not_called()
        else:
            run.assert_called_once_with(['nice', '-n', '10', 'make', 'test'])
print(f'PASS exact hostname guard; actual host={socket.gethostname()}, uid={os.geteuid()}; no privileged operations')
