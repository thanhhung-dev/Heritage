"""Launch Locust with unique report files; no target is selected implicitly."""
import argparse
from datetime import datetime, timezone
import os
from pathlib import Path
import subprocess
import sys

from stress_control import validate_target


def main() -> int:
    parser = argparse.ArgumentParser(description='Ramp 10..1000 API users, stop at sustained error/latency threshold')
    parser.add_argument('--url', required=True, type=validate_target, help='Explicit API origin (no /api suffix)')
    parser.add_argument('--slug', required=True)
    parser.add_argument('--output', required=True, type=Path, help='New directory for this run')
    parser.add_argument('--web', action='store_true', help='Open dashboard mode; wait for Start in browser')
    parser.add_argument('--web-port', type=int, default=8089, help='Dashboard loopback port (default: 8089)')
    args = parser.parse_args()
    if not 1 <= args.web_port <= 65535:
        parser.error('--web-port must be 1..65535')
    if not args.slug.strip() or '/' in args.slug:
        parser.error('--slug must identify one published heritage')
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    environment = {**os.environ, 'STRESS_API_URL': args.url, 'HERITAGE_SLUG': args.slug,
                   'STRESS_OUTPUT_DIR': str(output)}
    script = Path(__file__).with_name('stress.py')
    mode = ['--web-host', '127.0.0.1', '--web-port', str(args.web_port)] if args.web else ['--headless']
    command = [sys.executable, '-m', 'locust', '-f', str(script), *mode, '--host', args.url,
               '--csv', str(output / 'locust'), '--csv-full-history',
               '--html', str(output / 'report.html'), '--logfile', str(output / 'locust.log'),
               '--stop-timeout', '20']
    print(f'Stress target: {args.url}; slug={args.slug}; max users=1000', flush=True)
    print(f'Artifacts: {output}', flush=True)
    if args.web:
        print(f'Dashboard: http://127.0.0.1:{args.web_port} — press Start to begin', flush=True)
    (output / 'launch.txt').write_text(
        f'{datetime.now(timezone.utc).isoformat()}\nTarget: {args.url}\nSlug: {args.slug}\n', encoding='utf-8')
    try:
        return subprocess.call(command, env=environment)
    except KeyboardInterrupt:
        return 130


if __name__ == '__main__':
    raise SystemExit(main())
