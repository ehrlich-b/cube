"""Run the aggregate test gate only on a host permitted to run kernel tests."""
import socket
import subprocess
import sys

if socket.gethostname().startswith('forge'):
    print('BLOCKED: nice -n 10 make test; kernel tests are prohibited on forge. Rerun on a suitable non-forge host.', flush=True)
    sys.exit(75)
sys.exit(subprocess.call(['nice', '-n', '10', 'make', 'test']))
