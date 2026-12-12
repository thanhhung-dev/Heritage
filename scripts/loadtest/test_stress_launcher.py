"""Launcher command tests; subprocess is mocked and no load is generated."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import run_stress


class LauncherTests(unittest.TestCase):
    def command(self, web):
        with tempfile.TemporaryDirectory() as directory:
            args = ['run_stress.py', '--url', 'http://127.0.0.1:8000',
                    '--slug', 'fixture', '--output', str(Path(directory) / 'run')]
            if web:
                args += ['--web', '--web-port', '8090']
            with patch('sys.argv', args), patch.object(run_stress.subprocess, 'call', return_value=0) as call:
                self.assertEqual(run_stress.main(), 0)
                return call.call_args.args[0]

    def test_web_waits_for_start_and_binds_loopback(self):
        command = self.command(True)
        self.assertNotIn('--headless', command)
        self.assertNotIn('--autostart', command)
        self.assertEqual(command[command.index('--web-host') + 1], '127.0.0.1')
        self.assertEqual(command[command.index('--web-port') + 1], '8090')

    def test_terminal_mode_remains_headless(self):
        self.assertIn('--headless', self.command(False))
