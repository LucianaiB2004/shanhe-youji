"""Exercise the weather HUD with mocked HTTP responses and a controlled clock."""

import sys
from datetime import datetime, timezone
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


def verify(page):
    # Device in New York, public stations in China. Cross midnight in Beijing.
    start = datetime(2026, 12, 24, 15, 59, 55, tzinfo=timezone.utc)
    model = int(start.timestamp()) // 900 * 900
    requests, pending = [], []

    def respond(route, point, stamp):
        route.fulfill(headers={'Access-Control-Allow-Origin': '*'}, json={
            'current_units': {'time': 'unixtime', 'temperature_2m': '°C'},
            'current': {'time': stamp, 'weather_code': 2, 'temperature_2m': point},
        })

    def intercept(route):
        assert not route.request.headers.get('referer')
        requests.append(parse_qs(urlsplit(route.request.url).query)['latitude'][0])
        if len(requests) == 1:
            pending.append(route)
        elif len(requests) == 2:
            respond(route, 9, model)
        elif len(requests) == 3:
            route.abort()
        else:
            respond(route, 10, model + 900)

    page.route('**/amap-runtime-config.js*', lambda route: route.fulfill(
        body='window.__AMAP_RUNTIME_CONFIG__={}', content_type='application/javascript'))
    page.route('https://api.open-meteo.com/**', intercept)
    page.clock.install(time=start)
    page.goto(sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8788/')
    find = page.locator
    find('.route-slate').first.click()
    expect(find('.weather-now')).to_contain_text('涿州 天气加载中')
    find('.glider-tab').nth(1).click()
    expect(find('.weather-now')).to_have_text('杭州 多云 9℃')
    respond(pending.pop(), -3, model)
    page.clock.fast_forward(10000)
    expect(find('.weather-date')).to_have_text('2026-12-25')
    expect(find('.weather-now')).to_have_text('杭州 多云 9℃')
    find('.glider-tab').first.click()
    expect(find('.weather-now')).to_have_text('涿州 多云 -3℃')
    assert requests == ['39.43', '30.24']
    page.clock.fast_forward(60000)
    expect(find('.weather-now')).to_have_text('涿州 上次多云 -3℃')
    page.clock.fast_forward(61000)
    expect(find('.weather-now')).to_have_text('涿州 多云 10℃')
    page.set_viewport_size({'width': 320, 'height': 568})
    expect(find('.weather-clock')).to_be_visible()
    expect(find('.weather-source')).to_be_visible()
    expect(find('.weather-source')).to_have_attribute('href', 'https://open-meteo.com/')
    find('#hudWeatherReadout > button').click()
    expect(find('#weatherDetails')).to_contain_text('12-25 00:00')
    page.keyboard.press('Escape')
    expect(find('#weatherDetails')).to_be_hidden()
    page.evaluate("async () => (await import('/weather.js')).updateWeather({id:'local', coordinates:[1,2]})")
    page.clock.fast_forward(3600000)
    expect(find('.weather-now')).to_have_text('北京时间')
    expect(find('.weather-source')).to_be_hidden()
    assert requests == ['39.43', '30.24', '39.43', '39.43']


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome')
        verify(browser.new_page(timezone_id='America/New_York', reduced_motion='reduce'))
        browser.close()
    print('Weather HUD checks passed (simulated Open-Meteo responses).')
