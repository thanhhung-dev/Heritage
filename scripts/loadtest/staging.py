"""Read-only, low-load Locust demo for the HeritageGraph staging API."""

import os
import random
from urllib.parse import quote, urlparse

from gevent import sleep
from locust import HttpUser, LoadTestShape, between, task


STAGING_API_URL = os.environ.get("STAGING_API_URL", "").strip().rstrip("/")
HERITAGE_SLUG = os.environ.get("HERITAGE_SLUG", "").strip()
LOADTEST_DAY = os.environ.get("LOADTEST_DAY", "").strip()
DAY_PROFILES = {"1": (1, 5 * 60), "2": (3, 22 * 60), "3": (5, 22 * 60)}
parsed_url = urlparse(STAGING_API_URL)
if (parsed_url.scheme != "https" or not parsed_url.hostname or parsed_url.path
        or parsed_url.query or parsed_url.fragment or parsed_url.username is not None
        or parsed_url.password is not None):
    raise ValueError("Set STAGING_API_URL to the HTTPS origin of your staging API (no /api path).")
if not HERITAGE_SLUG or "/" in HERITAGE_SLUG:
    raise ValueError("Set HERITAGE_SLUG to one published staging heritage slug.")
if LOADTEST_DAY not in DAY_PROFILES:
    raise ValueError("Set LOADTEST_DAY to 1, 2 or 3 for one approved daily run.")


class HeritageVisitor(HttpUser):
    host = STAGING_API_URL
    wait_time = between(10, 30)

    @task
    def visit_tour(self):
        with self.client.get("/api/heritages", name="GET /api/heritages",
                             catch_response=True, timeout=15) as response:
            if response.status_code != 200:
                response.failure(f"Catalog returned HTTP {response.status_code}")
                return
            try:
                catalog = response.json()
            except ValueError:
                response.failure("Catalog is not JSON")
                return
            if not isinstance(catalog, list) or not any(
                isinstance(item, dict) and item.get("slug") == HERITAGE_SLUG for item in catalog
            ):
                response.failure("Selected heritage is missing from catalog")
                return

        sleep(random.uniform(2, 5))

        path = f"/api/heritages/{quote(HERITAGE_SLUG, safe='')}/tour"
        with self.client.get(path, name="GET /api/heritages/{slug}/tour",
                             catch_response=True, timeout=15) as response:
            if response.status_code != 200:
                response.failure(f"Tour returned HTTP {response.status_code}")
                return
            try:
                tour = response.json()
            except ValueError:
                response.failure("Tour is not JSON")
                return
            if (not isinstance(tour, dict) or not isinstance(tour.get("payload"), dict)
                    or not isinstance(tour.get("playback"), dict)):
                response.failure("Tour is missing payload or playback")


class DailyLoadShape(LoadTestShape):
    """One bounded closed-model run per day; at most one new user per second."""

    def tick(self):
        users, duration = DAY_PROFILES[LOADTEST_DAY]
        if self.get_run_time() < duration:
            return users, 1
        return None
