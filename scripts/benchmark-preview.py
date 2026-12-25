"""Compare local previews in Chrome, without external hosts or AMap credentials.

Each sample uses a new server and browser context, followed by a normal reload.
dataReadyMs records the application's data-ready flag, not visual readiness.
largestPaintMs is the latest LCP candidate one second after local eager images
finish loading and Chrome reports a paint. httpBytes includes response headers.
Requires Python Playwright and Google Chrome.

With --tour, after the cover reload the browser also opens the first chapter
and visits each station once. Click timings include story image decoding and
two animation frames. The first click waits for the application's markers
on a simulated JSAPI map. The benchmark excludes live tiles, WebGL and Loca.
"""
import argparse
import json
import os
from pathlib import Path
import re
import statistics
import subprocess

from playwright.sync_api import sync_playwright


AMAP_STUB = Path(__file__).resolve().parents[1] / 'tests/amap-stub.js'


def measure_preview(browser, project, tour=False):
    # Each trial has a fresh server, a fresh browser context and then a regular refresh.
    env = {key: value for key, value in os.environ.items() if not key.startswith('AMAP_')}
    # Override local .env too. Playwright network routes disable Chrome's HTTP cache.
    env.update(AMAP_JSAPI_KEY='benchmark-only', AMAP_SECURITY_JS_CODE='benchmark-only')
    proc = subprocess.Popen(
        ['node', str(project / 'scripts' / 'serve.mjs'), '--port', '0'],
        env=env, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, encoding='utf-8',
        creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
    )
    try:
        startup = proc.stdout.readline()
        match = re.search(r'http://127\.0\.0\.1:\d+/', startup)
        if not match:
            raise RuntimeError(f'Preview did not start in {project}')
        url = match.group()
        context = browser.new_context(viewport={'width': 1440, 'height': 900}, device_scale_factor=1)
        try:
            return measure_page(context.new_page(), url, tour)
        finally:
            context.close()
    finally:
        proc.terminate()
        proc.wait()


def measure_page(page, url, tour):
    page.add_init_script(path=AMAP_STUB)
    page.add_init_script("""
        new PerformanceObserver(list => {
          window.benchmarkLargestPaint = list.getEntries().at(-1).startTime;
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        new MutationObserver(() => {
          if (document.documentElement.dataset.ready === '1' && !window.benchmarkReadyMs) {
            window.benchmarkReadyMs = performance.now();
          }
        }).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-ready'] });
    """)
    session = page.context.new_cdp_session(page)
    session.send('Network.enable')
    responses, actual_status, transfer = {}, {}, {}
    page_errors = []
    session.on('Network.responseReceived', lambda e: responses.update({
        e['requestId']: (e['response']['url'], e['response']['status'])
    }))
    session.on('Network.responseReceivedExtraInfo', lambda e: actual_status.update({
        e['requestId']: e['statusCode']
    }))
    session.on('Network.loadingFinished', lambda e: transfer.update({
        e['requestId']: e['encodedDataLength']
    }))
    page.on('pageerror', lambda error: page_errors.append(str(error)))
    result = {}
    for phase in ('cold', 'reload'):
        responses.clear()
        actual_status.clear()
        transfer.clear()
        if phase == 'cold':
            page.goto(url, wait_until='load')
        else:
            page.reload(wait_until='load')
        page.wait_for_function('window.benchmarkReadyMs > 0', timeout=10000)
        page.wait_for_function("""
            Array.from(document.images).filter(img => img.loading !== 'lazy' && img.src.startsWith(location.origin))
              .every(img => img.complete && img.naturalWidth > 0)
        """, timeout=10000)
        # A new headless browser may need extra time to start its compositor.
        page.wait_for_function("""
            window.benchmarkLargestPaint > 0 && performance.getEntriesByName('first-contentful-paint').length > 0
        """, timeout=10000)
        # Chrome can report a later candidate after a CSS entry animation.
        page.wait_for_timeout(1000)
        local = {i: actual_status.get(i, code) for i, (link, code) in responses.items() if link.startswith(url)}
        if page_errors or any(code >= 400 for code in local.values()):
            raise RuntimeError(f'{phase}: page errors={len(page_errors)}, HTTP statuses={sorted(set(local.values()))}')
        missing = set(local) - transfer.keys()
        if missing:
            raise RuntimeError(f'{phase}: {len(missing)} local responses have incomplete byte counts')
        result[phase] = {
            'firstByteMs': page.evaluate("performance.getEntriesByType('navigation')[0].responseStart"),
            'dataReadyMs': page.evaluate('window.benchmarkReadyMs'),
            'firstContentfulPaintMs': page.evaluate("performance.getEntriesByName('first-contentful-paint')[0].startTime"),
            'largestPaintMs': page.evaluate('window.benchmarkLargestPaint'),
            'httpBytes': sum(transfer[i] for i in local),
            'notModified': sum(code == 304 for code in local.values()),
        }
    if tour:
        responses.clear()
        transfer.clear()
        timings = page.evaluate("""
            async () => {
                const durations = [];
                const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
                async function select(button) {
                    const start = performance.now();
                    button.click();
                    await document.querySelector('#deckMediaBox img').decode();
                    if (!durations.length) {
                        while (!window.testMap || !document.querySelector('#mapStatus[hidden]')
                               || !document.querySelector('#amapWorld .star-beacon.is-active')) {
                            if (performance.now() - start > 5000) throw Error('Map markers not ready');
                            await frame();
                        }
                    }
                    await frame();
                    await frame();
                    durations.push(performance.now() - start);
                }
                await select(document.querySelector('.route-slate'));
                const count = document.querySelectorAll('.glider-tab').length;
                for (let c = 0; c < count; c++) {
                    if (c) await select(document.querySelectorAll('.glider-tab')[c]);
                    for (const stop of [...document.querySelectorAll('.star-stop')].slice(1)) {
                        await select(stop);
                    }
                }
                return durations;
            }
        """)
        page.wait_for_load_state('networkidle')
        local = {i: code for i, (link, code) in responses.items() if link.startswith(url)}
        if page_errors or any(code >= 400 or i not in transfer for i, code in local.items()):
            raise RuntimeError('Incomplete tour or failed local resource')
        result['tour'] = {
            'stations': len(timings),
            'openMs': timings[0],
            'nextMedianMs': statistics.median(timings[1:]),
            'nextSlowestMs': max(timings[1:]),
            'extraHttpBytes': sum(transfer[i] for i in local),
        }
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--project', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--compare', type=Path, help='Optional second project directory containing scripts/serve.mjs and public/')
    parser.add_argument('--runs', type=int, default=7)
    parser.add_argument('--tour', action='store_true', help='Also visit all stations in the current atlas')
    args = parser.parse_args()
    if args.runs < 1:
        parser.error('--runs must be at least 1')
    projects = {'project': args.project}
    if args.compare:
        projects['comparison'] = args.compare
    samples = {name: [] for name in projects}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='chrome', args=[
            '--disable-background-networking',
            '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
        ])
        version = browser.version
        try:
            for step in range(args.runs):
                order = list(projects.items())
                if step % 2:
                    order.reverse()
                for name, directory in order:
                    samples[name].append(measure_preview(browser, directory, args.tour and name == 'project'))
        finally:
            browser.close()
    result = {}
    for name, rows in samples.items():
        result[name] = {
            phase: {key: round(statistics.median(row[phase][key] for row in rows), 1)
                    for key in rows[0][phase]}
            for phase in rows[0]
        }
    print(json.dumps({'chrome': version, 'map': 'simulated JSAPI', 'runsPerProject': args.runs,
                      'median': result}, indent=2))


if __name__ == '__main__':
    main()
