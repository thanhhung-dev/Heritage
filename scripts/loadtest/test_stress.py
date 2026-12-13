"""Offline tests; never start users or send HTTP requests."""
import unittest

from stress_control import LoadPlan, WindowMetrics, validate_target


class LoadPlanTests(unittest.TestCase):
    def test_hold_starts_only_when_target_is_reached(self):
        plan = LoadPlan()
        self.assertEqual(plan.advance(0, 0), 10)
        self.assertEqual(plan.advance(10, 10), 10)
        self.assertEqual(plan.advance(129, 10), 10)
        self.assertEqual(plan.advance(130, 10), 50)
        self.assertEqual(plan.completed, [10])

    def test_maximum_is_1000_and_then_finished(self):
        plan = LoadPlan()
        now = 0
        for target in (10, 50, 100, 250, 500, 750, 1000):
            self.assertEqual(plan.advance(now, target), target)
            now += 120
            result = plan.advance(now, target)
        self.assertIsNone(result)
        self.assertEqual(plan.completed[-1], 1000)

    def test_unreached_target_does_not_advance(self):
        plan = LoadPlan()
        plan.advance(0, 0)
        with self.assertRaisesRegex(RuntimeError, 'target'):
            plan.advance(61, 1)
        self.assertEqual(plan.completed, [])


class MetricsTests(unittest.TestCase):
    def add_window(self, metrics, at, failures=1, latency=100):
        for i in range(20):
            metrics.record(at, 'GET catalog', latency, i < failures)

    def test_threshold_requires_thirty_continuous_seconds(self):
        metrics = WindowMetrics()
        for now in range(31):
            self.add_window(metrics, now)
            result = metrics.snapshot(now)
        self.assertTrue(result['should_stop'])
        self.assertIn('error_rate', result['breaches'])

    def test_recovery_resets_timer(self):
        metrics = WindowMetrics()
        self.add_window(metrics, 0)
        metrics.snapshot(0)
        self.add_window(metrics, 11, failures=0)
        self.assertIsNone(metrics.snapshot(11)['breach_since'])
        self.add_window(metrics, 12, failures=20)
        self.assertFalse(metrics.snapshot(12)['should_stop'])

    def test_latency_breach_and_low_sample_guard(self):
        metrics = WindowMetrics()
        metrics.record(0, 'GET tour', 6000, False)
        self.assertEqual(metrics.snapshot(0)['breaches'], [])
        self.add_window(metrics, 1, failures=0, latency=6000)
        self.assertIn('p95_latency', metrics.snapshot(1)['breaches'])

    def test_route_failure_is_not_hidden_by_fast_route(self):
        metrics = WindowMetrics()
        self.add_window(metrics, 0, failures=20)
        for _ in range(1000):
            metrics.record(0, 'GET tour', 100, False)
        snapshot = metrics.snapshot(0)
        self.assertLess(snapshot['error_rate'], 0.05)
        self.assertIn('GET catalog:error_rate', snapshot['breaches'])

    def test_samples_expire_and_report_no_percentile(self):
        metrics = WindowMetrics()
        self.add_window(metrics, 0)
        snapshot = metrics.snapshot(11)
        self.assertEqual(snapshot['requests'], 0)
        self.assertIsNone(snapshot['p95_ms'])
        self.assertFalse(snapshot['should_stop'])


class TargetTests(unittest.TestCase):
    def test_https_and_explicit_loopback_http(self):
        self.assertEqual(validate_target('https://staging.example/'), 'https://staging.example')
        self.assertEqual(validate_target('http://127.0.0.1:8000'), 'http://127.0.0.1:8000')
        for value in ('http://public.example', 'https://x/api', 'https://x?token=a', 'https://user:pass@x', 'ftp://x'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                validate_target(value)


if __name__ == '__main__':
    unittest.main()
