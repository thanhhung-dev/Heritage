"""Bounded, single-process API stress experiment. Run via run_stress.py."""
import csv
from datetime import datetime, timezone
import json
import logging
import os
from pathlib import Path
import random
import sys
import time
from urllib.parse import quote

import gevent
from flask import jsonify, request
from locust import HttpUser, LoadTestShape, between, events, task
from locust.html import get_html_report
from locust.runners import LocalRunner

from stress_control import LoadPlan, SPAWN_RATE, STAGES, WindowMetrics, validate_target

TARGET = validate_target(os.environ.get('STRESS_API_URL', ''))
SLUG = os.environ.get('HERITAGE_SLUG', '').strip()
if not SLUG or '/' in SLUG:
    raise ValueError('HERITAGE_SLUG must identify one published heritage')
OUTPUT = Path(os.environ['STRESS_OUTPUT_DIR'])
logger = logging.getLogger(__name__)


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class StressRun:
    def __init__(self, environment):
        self.environment = environment
        self.plan = LoadPlan()
        self.metrics = WindowMetrics()
        self.started = time.monotonic()
        self.last = {}
        self.reason = None
        self.running = True
        self.cpu_warning = False
        self.stages_with_breaches = set()
        OUTPUT.mkdir(parents=True, exist_ok=True)
        self.timeline = (OUTPUT / 'timeline.jsonl').open('x', encoding='utf-8')
        self.csv_file = (OUTPUT / 'timeline.csv').open('x', newline='', encoding='utf-8')
        self.csv = csv.DictWriter(self.csv_file, fieldnames=[
            'at', 'elapsed_seconds', 'target_users', 'actual_users', 'rps', 'requests',
            'failures', 'error_rate', 'p95_ms', 'p99_ms', 'generator_cpu_percent',
            'generator_memory_bytes', 'breaches',
        ])
        self.csv.writeheader()
        self.summary = {
            'started_at': utc_now(), 'target': TARGET, 'slug': SLUG, 'stages': STAGES,
            'hold_seconds': 120, 'spawn_per_second': SPAWN_RATE,
            'thresholds': {'error_rate': .05, 'p95_ms': 5000, 'window_seconds': 10,
                           'sustained_seconds': 30, 'minimum_samples': 20},
        }
        self.save_summary()

    def sample(self):
        runner = self.environment.runner
        elapsed = time.monotonic() - self.started
        metrics = self.metrics.snapshot(elapsed)
        if metrics['breaches']:
            self.stages_with_breaches.add(self.plan.target)
        self.last = {
            'at': utc_now(), 'elapsed_seconds': elapsed, 'target_users': self.plan.target,
            'actual_users': runner.user_count,
            'generator_cpu_percent': runner.current_cpu_usage,
            'generator_memory_bytes': runner.current_memory_usage,
            **metrics,
        }
        self.timeline.write(json.dumps(self.last) + '\n')
        self.timeline.flush()
        self.csv.writerow({key: json.dumps(self.last[key]) if key == 'breaches' else self.last[key]
                           for key in self.csv.fieldnames})
        self.csv_file.flush()
        if metrics['should_stop']:
            self.finish('threshold_exceeded')
            return False
        return True

    def finish(self, reason):
        if self.reason is not None:
            return
        self.reason = reason
        if reason != 'maximum_completed_without_threshold':
            self.environment.process_exit_code = 2
        logger.warning('Stress run stopping: %s; target=%s actual=%s; output=%s',
                       reason, self.plan.target, self.environment.runner.user_count, OUTPUT)
        self.save_summary()

    def save_summary(self):
        document = {
            **self.summary, 'reason': self.reason or 'running',
            'last_completed_stage_users': self.plan.completed[-1] if self.plan.completed else None,
            'completed_stages': self.plan.completed,
            'last_clean_completed_stage_users': next((stage for stage in reversed(self.plan.completed)
                                                     if stage not in self.stages_with_breaches), None),
            'stages_with_breaches': sorted(stage for stage in self.stages_with_breaches if stage is not None),
            'total_requests': self.metrics.total_requests,
            'total_failures': self.metrics.total_failures,
            'generator_cpu_warning': self.cpu_warning, 'last_sample': self.last,
            'updated_at': utc_now(),
        }
        temporary = OUTPUT / 'summary.tmp'
        temporary.write_text(json.dumps(document, indent=2), encoding='utf-8')
        temporary.replace(OUTPUT / 'summary.json')

    def close(self):
        self.running = False
        if self.reason is None:
            self.finish('interrupted')
        self.save_summary()
        self.timeline.close()
        self.csv_file.close()


active_run = None


class StressVisitor(HttpUser):
    host = TARGET
    wait_time = between(10, 30)

    @task
    def visit(self):
        with self.client.get('/api/heritages', name='GET /api/heritages',
                             catch_response=True, timeout=15, allow_redirects=False) as response:
            if response.status_code != 200:
                response.failure(f'Catalog HTTP {response.status_code}')
                return
            try:
                catalog = response.json()
            except ValueError:
                response.failure('Catalog is not JSON')
                return
            if not isinstance(catalog, list) or not any(
                isinstance(item, dict) and item.get('slug') == SLUG for item in catalog
            ):
                response.failure('Selected heritage missing from catalog')
                return
        gevent.sleep(random.uniform(2, 5))
        with self.client.get('/api/heritages/' + quote(SLUG, safe='') + '/tour',
                             name='GET /api/heritages/{slug}/tour', catch_response=True,
                             timeout=15, allow_redirects=False) as response:
            if response.status_code != 200:
                response.failure(f'Tour HTTP {response.status_code}')
                return
            try:
                tour = response.json()
            except ValueError:
                response.failure('Tour is not JSON')
                return
            if (not isinstance(tour, dict) or not isinstance(tour.get('payload'), dict)
                    or not isinstance(tour.get('playback'), dict)):
                response.failure('Tour missing payload/playback')


class StressShape(LoadTestShape):
    def tick(self):
        # Locust asks for the first shape tick before firing test_start.
        if active_run is None:
            return STAGES[0], SPAWN_RATE
        if active_run.reason is not None:
            return None
        try:
            if time.monotonic() - active_run.started >= 25 * 60:
                active_run.finish('time_limit')
                return None
            if active_run.metrics.breach_since is not None:
                return active_run.plan.target, SPAWN_RATE
            target = active_run.plan.advance(
                time.monotonic() - active_run.started, self.get_current_user_count())
        except RuntimeError:
            active_run.finish('generator_target_not_reached')
            return None
        if target is None:
            active_run.finish('maximum_completed_without_threshold')
            return None
        return target, SPAWN_RATE


def stop_load(environment):
    if environment.parsed_options.headless:
        environment.runner.quit()
    else:
        environment.runner.stop()


def monitor(run):
    try:
        while run.running and run.reason is None:
            if not run.sample():
                stop_load(run.environment)
                return
            run.save_summary()
            gevent.sleep(1)
    except Exception:
        logger.exception('Stress monitor failed; stopping load')
        if run.running:
            try:
                run.finish('monitor_error')
            finally:
                stop_load(run.environment)


@events.init.add_listener
def validate_runner(environment, **kwargs):
    if not isinstance(environment.runner, LocalRunner):
        sys.exit('This stress script supports one local runner only; distributed mode is not configured')
    if environment.host and environment.host.rstrip('/') != TARGET:
        sys.exit('--host must match STRESS_API_URL')
    if environment.web_ui:
        @environment.web_ui.app.before_request
        def protect_web_run():
            if request.path != '/swarm' or request.method != 'POST':
                return None
            if active_run is not None:
                return jsonify(success=False, message='One run per launch. Restart with a new output directory.'), 409
            if request.form.get('host', TARGET).rstrip('/') != TARGET:
                return jsonify(success=False, message='Host must match the URL passed to the launcher.'), 400
            if not isinstance(environment.shape_class, StressShape):
                return jsonify(success=False, message='StressShape is required.'), 400
            return None


@events.test_start.add_listener
def start(environment, **kwargs):
    global active_run
    try:
        active_run = StressRun(environment)
    except Exception:
        logger.exception('Cannot initialize report files; stopping before spawning users')
        environment.process_exit_code = 2
        gevent.spawn(stop_load, environment)
        return
    gevent.spawn(monitor, active_run)


@events.request.add_listener
def record(request_type, name, response_time, response_length, exception, **kwargs):
    if active_run and active_run.running and active_run.reason is None:
        active_run.metrics.record(time.monotonic() - active_run.started, name,
                                  response_time, exception is not None)


@events.cpu_warning.add_listener
def cpu_warning(environment, **kwargs):
    if active_run:
        active_run.cpu_warning = True


@events.test_stop.add_listener
def stop(environment, **kwargs):
    if active_run:
        active_run.close()
        if environment.web_ui:
            try:
                (OUTPUT / 'report.html').write_text(
                    get_html_report(environment, show_download_link=False), encoding='utf-8')
            except Exception:
                logger.exception('Cannot save HTML report; timeline and summary remain available')
