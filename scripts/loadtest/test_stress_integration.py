"""Exercise real Locust adapters with a fake runner; no HTTP or spawned users."""
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
from types import SimpleNamespace
import json

import gevent
from locust.env import Environment
from locust.event import Events
from locust.argument_parser import parse_options

os.environ.setdefault('STRESS_API_URL', 'http://127.0.0.1:8000')
os.environ.setdefault('HERITAGE_SLUG', 'fixture')
os.environ.setdefault('STRESS_OUTPUT_DIR', '/tmp/not-used-heritage-stress-test')
import stress


class AdapterTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.output_patch = patch.object(stress, 'OUTPUT', Path(self.directory.name))
        self.output_patch.start()
        self.environment = SimpleNamespace(
            runner=SimpleNamespace(user_count=50, current_cpu_usage=10,
                                   current_memory_usage=1024, quit=Mock(), stop=Mock()),
            parsed_options=SimpleNamespace(headless=True),
            process_exit_code=None,
        )
        self.run = stress.StressRun(self.environment)
        stress.active_run = self.run

    def tearDown(self):
        if self.run.running:
            self.run.close()
        stress.active_run = None
        self.output_patch.stop()
        self.directory.cleanup()

    def test_monitor_stops_at_threshold_and_flushes_logs(self):
        base = self.run.started
        for now in range(31):
            for _ in range(20):
                self.run.metrics.record(now, 'GET tour', 100, True)
            with patch.object(stress.time, 'monotonic', return_value=base + now):
                if now < 30:
                    self.assertTrue(self.run.sample())
        with patch.object(stress.time, 'monotonic', return_value=base + 30):
            stress.monitor(self.run)
        self.environment.runner.quit.assert_called_once()
        self.assertEqual(self.environment.process_exit_code, 2)
        self.run.close()
        summary = json.loads((Path(self.directory.name) / 'summary.json').read_text())
        self.assertEqual(summary['reason'], 'threshold_exceeded')
        self.assertEqual(summary['last_sample']['actual_users'], 50)
        self.assertEqual(len((Path(self.directory.name) / 'timeline.jsonl').read_text().splitlines()), 31)
        self.assertIn('p99_ms', (Path(self.directory.name) / 'timeline.csv').read_text())

    def test_shape_pauses_increase_during_breach(self):
        self.run.metrics.breach_since = 0
        shape = stress.StressShape()
        self.assertEqual(shape.tick(), (10, 10))
        self.assertEqual(self.run.plan.index, 0)

    def test_first_shape_tick_bootstraps_test_start(self):
        with patch.object(stress, 'active_run', None):
            self.assertEqual(stress.StressShape().tick(), (10, 10))

    def test_deadline_stops_even_when_no_responses(self):
        shape = stress.StressShape()
        with patch.object(stress.time, 'monotonic', return_value=self.run.started + 1501):
            self.assertIsNone(shape.tick())
        self.assertEqual(self.run.reason, 'time_limit')

    def test_completed_run_reports_no_limit_found(self):
        self.run.plan.index = 7
        self.run.plan.completed = list(stress.STAGES)
        shape = stress.StressShape()
        shape.runner = self.environment.runner
        self.assertIsNone(shape.tick())
        self.assertEqual(self.run.reason, 'maximum_completed_without_threshold')
        self.assertIsNone(self.environment.process_exit_code)

    def test_monitor_error_stops_load(self):
        with patch.object(self.run, 'sample', side_effect=OSError('disk full')):
            with self.assertLogs(stress.logger, level='ERROR'):
                stress.monitor(self.run)
        self.environment.runner.quit.assert_called_once()
        self.assertEqual(self.run.reason, 'monitor_error')

    def test_web_threshold_stops_users_without_quitting_dashboard(self):
        self.environment.parsed_options.headless = False
        with patch.object(self.run, 'sample', return_value=False):
            stress.monitor(self.run)
        self.environment.runner.stop.assert_called_once()
        self.environment.runner.quit.assert_not_called()

    def test_web_monitor_error_keeps_dashboard_available(self):
        self.environment.parsed_options.headless = False
        with patch.object(self.run, 'sample', side_effect=OSError('disk full')):
            with self.assertLogs(stress.logger, level='ERROR'):
                stress.monitor(self.run)
        self.environment.runner.stop.assert_called_once()
        self.environment.runner.quit.assert_not_called()

    def test_runner_guard_rejects_unsupported_mode(self):
        with self.assertRaises(SystemExit):
            stress.validate_runner(self.environment)

    def test_disk_failure_cannot_prevent_stopping_load(self):
        with patch.object(self.run, 'sample', side_effect=OSError('disk full')), \
                patch.object(self.run, 'save_summary', side_effect=OSError('disk full')):
            with self.assertLogs(stress.logger, level='ERROR'), self.assertRaises(OSError):
                stress.monitor(self.run)
        self.environment.runner.quit.assert_called_once()
        self.assertEqual(self.environment.process_exit_code, 2)


class RunnerLifecycleTests(unittest.TestCase):
    @patch('sys.argv', ['locust'])
    def test_web_start_stop_retains_dashboard_and_html(self):
        isolated_events = Events()
        isolated_events.test_start.add_listener(stress.start)
        isolated_events.test_stop.add_listener(stress.stop)
        environment = Environment(user_classes=[stress.StressVisitor], events=isolated_events,
                                  shape_class=stress.StressShape(), host=stress.TARGET,
                                  parsed_options=parse_options([]))
        runner = environment.create_local_runner()
        web = environment.create_web_ui(host='127.0.0.1', port=0, delayed_start=True)
        with tempfile.TemporaryDirectory() as directory, \
                patch.object(stress, 'OUTPUT', Path(directory)), \
                patch.object(stress.StressVisitor, 'tasks', [lambda user: gevent.sleep(.1)]), \
                patch.object(stress, 'active_run', None):
            try:
                stress.validate_runner(environment)
                client = web.app.test_client()
                self.assertEqual(client.get('/').status_code, 200)
                self.assertEqual(runner.user_count, 0)
                rejected = client.post('/swarm', data={'host': 'https://wrong.example'})
                self.assertEqual(rejected.status_code, 400)
                self.assertEqual(runner.user_count, 0)
                response = client.post('/swarm', data={'host': stress.TARGET})
                self.assertTrue(response.json['success'])
                with gevent.Timeout(5):
                    while runner.user_count != 10 or stress.active_run is None:
                        gevent.sleep(.01)
                # Threshold stop in web mode must stop users and leave the server intact.
                stress.active_run.finish('threshold_exceeded')
                stress.stop_load(environment)
                self.assertEqual(runner.user_count, 0)
                self.assertEqual(client.get('/stats/requests').status_code, 200)
                self.assertEqual(client.post('/swarm', data={'host': stress.TARGET}).status_code, 409)
                self.assertTrue((Path(directory) / 'report.html').exists())
                self.assertEqual(stress.active_run.metrics.total_requests, 0)
            finally:
                runner.quit()

    def test_locust_shape_starts_and_saves_report_without_http(self):
        isolated_events = Events()
        isolated_events.test_start.add_listener(stress.start)
        isolated_events.test_stop.add_listener(stress.stop)
        environment = Environment(user_classes=[stress.StressVisitor],
                                  events=isolated_events, shape_class=stress.StressShape())
        runner = environment.create_local_runner()
        with tempfile.TemporaryDirectory() as directory, \
                patch.object(stress, 'OUTPUT', Path(directory)), \
                patch.object(stress.StressVisitor, 'tasks', [lambda user: gevent.sleep(.1)]), \
                patch.object(stress, 'active_run', None):
            try:
                runner.start_shape()
                with gevent.Timeout(5):
                    while runner.user_count != 10 or stress.active_run is None:
                        gevent.sleep(.01)
                self.assertEqual(stress.active_run.metrics.total_requests, 0)
            finally:
                runner.quit()
            summary = json.loads((Path(directory) / 'summary.json').read_text())
            self.assertEqual(summary['reason'], 'interrupted')
            self.assertTrue((Path(directory) / 'timeline.csv').exists())


if __name__ == '__main__':
    unittest.main()
