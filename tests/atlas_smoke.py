"""Exercise the atlas in Chrome with simulated JSAPI, including on a deployed URL."""

import json
import re
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8788/'
ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'public/data/chapters.json'
REPORTS = ROOT / 'data/qianyu-slots.json'
AMAP_STUB = Path(__file__).with_name('amap-stub.js').read_text(encoding='utf-8')
CONFIG_URL = '**/amap-runtime-config.js*'
MAP_URL = 'https://webapi.amap.com/maps?*'


def serve_map_stub(route):
    query = parse_qs(urlsplit(route.request.url).query)
    if query.get('v') != ['2.0'] or query.get('key') != ['test-only']:
        route.abort()
        raise AssertionError('Expected JSAPI v2.0 and the injected browser test key')
    route.fulfill(body='window.sdkRuns = (window.sdkRuns || 0) + 1;\n' + AMAP_STUB,
                  content_type='application/javascript')


def verify_lens(page, lens, label):
    find = page.locator
    expect(find('html')).to_have_attribute('data-lens', lens)
    expect(find(f'[data-set-lens="{lens}"]')).to_have_attribute('aria-pressed', 'true')
    expect(find('#hudEngineTag')).to_contain_text(label)
    expect(find('#mapStatus')).to_be_hidden()
    expect(find('#amapWorld')).to_have_attribute('aria-busy', 'false')
    # Check the actual layer calls as well as the switch and legend.
    assert page.evaluate('testMap.layerVisibility()') == (
        [False, True, True] if lens == 'satellite' else [True, False, False])


def verify_first_map(page, chapter):
    find = page.locator
    page.evaluate('window.holdMapComplete = true')
    find('.route-slate').first.click()
    page.wait_for_function('!!window.testMap')
    expect(find('#mapStatus')).to_be_visible()
    expect(find('#amapWorld')).to_have_attribute('aria-busy', 'true')
    expect(find('#retryMapBtn')).to_be_hidden()
    page.evaluate('window.holdMapComplete = false; testMap.complete()')
    verify_lens(page, 'street', '街道')
    expect(find('#amapWorld .star-beacon')).to_have_count(len(chapter['events']))
    expect(find('.star-beacon.is-active')).to_contain_text(chapter['events'][0]['ancientPlace'])
    assert page.evaluate('testMap.targets.map(marker => marker.position)') == [
        station['coordinates'] for station in chapter['events']]
    page.evaluate('window.holdSatellite = true')
    find('[data-set-lens=satellite]').click()
    expect(find('#satelliteNotice')).to_be_visible()
    expect(find('#hudEngineTag')).to_contain_text('街道')
    assert page.evaluate('testMap.layerVisibility()') == [True, True, False]
    find('[data-set-lens=cosmos]').click()
    page.evaluate('window.holdSatellite = false; testMap.satellite.complete()')
    expect(find('#satelliteNotice')).to_be_hidden()
    verify_lens(page, 'cosmos', '夜读')
    for lens, label in [('satellite', '卫星'), ('cosmos', '夜读'), ('street', '街道')]:
        find(f'[data-set-lens="{lens}"]').click()
        verify_lens(page, lens, label)

    # A previously completed SDK layer may not emit complete again at a new zoom.
    page.evaluate('() => { window.oldSatellite = testMap.satellite }')
    page.evaluate('testMap.setZoomAndCenter(13, testMap.center)')
    find('[data-set-lens=satellite]').click()
    verify_lens(page, 'satellite', '卫星')
    assert page.evaluate('testMap.satellite !== oldSatellite && !testMap.layers.includes(oldSatellite)')
    find('[data-set-lens=street]').click()
    verify_lens(page, 'street', '街道')

    # Updating the range rings during travel must not cancel the arrival callback.
    find('#playAstrolabeBtn').click()
    expect(find('.traveler-avatar.is-moving')).to_be_visible()
    find('#radarRingBtn').click()
    expect(find('#radarRingBtn')).to_have_attribute('aria-pressed', 'false')
    if find('#voiceNarrateBtn').get_attribute('aria-pressed') == 'true':
        find('#voiceNarrateBtn').click()
    expect(find('#deckStationTitle')).to_have_text(chapter['events'][1]['title'], timeout=10000)
    find('#playAstrolabeBtn').click()
    find('#radarRingBtn').click()
    find('#reopenOvertureBtn').click()


def verify_gallery_and_timeline(page, chapters):
    find = page.locator
    total_images = 1 + sum(len(c['events']) for c in chapters)
    # Rapid double-click guard while gallery.js loads asynchronously.
    find('#appreciateBtn').dblclick()
    expect(find('#gallery')).to_be_visible()
    expect(find('#artCounter')).to_have_text(f'01 / {total_images}')
    expect(find('#artPlace')).to_contain_text('扉页')
    page.wait_for_function("document.querySelector('#artFrame img')?.naturalWidth > 0")
    expect(find('#artRead')).to_have_text('返回选卷')

    # Walk every single picture in the full gallery (cover + 13 stations).
    for idx in range(1, total_images):
        page.keyboard.press('ArrowRight')
        expect(find('#artCounter')).to_have_text(f'{str(idx + 1).zfill(2)} / {total_images}')
        page.wait_for_function("!document.querySelector('#artFrame').hasAttribute('aria-busy') && document.querySelector('#artFrame img')?.naturalWidth > 0")
        expect(find('#artFrame img')).to_have_attribute('alt', find('#artTitle').inner_text())

    # Jump straight into the last station from the gallery.
    last_station = chapters[-1]['events'][-1]
    find('#artRead').click()
    expect(find('#gallery')).not_to_be_visible()
    expect(find('#deckStationTitle')).to_have_text(last_station['title'])

    # Reopen from both reader triggers (.view-art and #deckMediaBox).
    find('.view-art').click()
    expect(find('#gallery')).to_be_visible()
    expect(find('#artCounter')).to_have_text(f'{str(total_images).zfill(2)} / {total_images}')
    page.keyboard.press('Escape')
    expect(find('#gallery')).not_to_be_visible()
    find('#deckMediaBox').click()
    expect(find('#gallery')).to_be_visible()
    page.keyboard.press('Escape')
    expect(find('#gallery')).not_to_be_visible()

    # Verify chronological vs uniform timeline scale.
    find('.glider-tab').first.click()
    chrono_btn = find('[data-rhythm="chronological"]')
    uniform_btn = find('[data-rhythm="uniform"]')
    chrono_btn.click()
    expect(chrono_btn).to_have_attribute('aria-pressed', 'true')
    expect(find('#constellationRail')).to_have_attribute('data-stagger', 'true')
    first_left = float(find('.star-stop').nth(0).evaluate('e => parseFloat(e.style.left)'))
    second_left = float(find('.star-stop').nth(1).evaluate('e => parseFloat(e.style.left)'))
    last_left = float(find('.star-stop').last.evaluate('e => parseFloat(e.style.left)'))
    assert first_left == 0 and abs(last_left - 100) < 1e-6
    assert second_left > 50, f'Expected 161->194 (33/62y) > 50%, got {second_left}'
    expect(find('.star-stop[data-gap]').first).to_be_visible()

    uniform_btn.click()
    expect(uniform_btn).to_have_attribute('aria-pressed', 'true')
    expect(find('#constellationRail')).to_have_attribute('data-stagger', 'false')
    uniform_second = float(find('.star-stop').nth(1).evaluate('e => parseFloat(e.style.left)'))
    assert abs(uniform_second - (100 / (len(chapters[0]['events']) - 1))) < 1e-4

    find('#reopenOvertureBtn').click()


def point_query(link, path, coordinates, name):
    url = urlsplit(link.get_attribute('href'))
    assert (url.scheme, url.hostname, url.path) == ('https', 'uri.amap.com', path)
    query = parse_qs(url.query)
    assert query['coordinate'] == ['gaode']
    assert link.get_attribute('target') == '_blank'
    if path == '/marker':
        assert query['name'] == [name]
        pair = query['position'][0].split(',')
    else:
        pair = query['to'][0].split(',', 2)
        assert pair.pop() == name
    assert list(map(float, pair)) == coordinates
    return query


def verify_reader(page, chapters):
    find = page.locator
    page.goto(URL)
    expect(find('#appreciateBtn')).to_be_enabled()
    for w, h in [(320, 568), (390, 844), (768, 1024), (844, 390), (1440, 900)]:
        page.set_viewport_size({'width': w, 'height': h})
        image = find('.overture__scroll img')
        expect(image).to_be_in_viewport(ratio=0.99)
        assert image.evaluate('e => getComputedStyle(e).objectFit === "contain"')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        expect(find('#createStory')).to_be_in_viewport()
    page.click('#showGuide')
    expect(find('#guide')).to_be_visible()
    page.keyboard.press('Escape')
    expect(find('#guide')).not_to_be_visible()
    verify_first_map(page, chapters[0])
    verify_gallery_and_timeline(page, chapters)
    find('.route-slate').first.click()
    for chapter_index, chapter in enumerate(chapters):
        if chapter_index:
            find('.glider-tab').nth(chapter_index).click()
        beacons = find('#amapWorld .star-beacon')
        expect(beacons).to_have_count(len(chapter['events']))
        for index, station in enumerate(chapter['events']):
            beacons.nth(index).click()
            expect(find('.star-beacon.is-active')).to_contain_text(station['ancientPlace'])
            assert page.evaluate('testMap.center') == station['coordinates']
            expect(find('#deckStationTitle')).to_have_text(station['title'])
            page.wait_for_function("document.querySelector('#deckMediaBox img')?.naturalWidth > 0")
            expect(find('#deckMediaBox img')).to_have_attribute('src', station['mediaUrl'])
            if station.get('legFromPrev'):
                page.click('#collisionGauge summary')
                expect(find('#collisionGauge p')).to_be_visible()
            page.click('#medalOrb')
            quiz = station['quiz']
            find('.challenge-btn').nth(quiz['answerIndex']).click()
            expect(find('#challengeExplain')).to_have_text(quiz['explanation'])

            page.click('#htab-radar')
            expect(find('.pair-bar')).to_have_count(10)
            anchors = station['spatialInsight']['topNearbyPois']
            expect(find('#nearbyAnchorList a')).to_have_count(len(anchors))
            for i, poi in enumerate(anchors):
                point_query(find('#nearbyAnchorList a').nth(i), '/marker', poi['coordinates'], poi['name'])
            for link in find('.pbar-row > a, .pair-bar:first-child').all():
                search = urlsplit(link.get_attribute('href'))
                assert search.hostname == 'www.amap.com' and search.path == '/ssr/embed/search'
                q = parse_qs(search.query)
                assert q['radius'] == ['1000'] and q['keyword']
                assert [float(q[k][0]) for k in ('lng', 'lat')] == station['coordinates']
            find('#compareStations button').last.click()
            other = [e for e in chapter['events'] if e['id'] != station['id']][-1]
            bars = find('.pair-bar + .pair-bar')
            expect(bars).to_have_count(5)
            for link in bars.all():
                q = parse_qs(urlsplit(link.get_attribute('href')).query)
                assert [float(q[k][0]) for k in ('lng', 'lat')] == other['coordinates']
            expect(find('.star-beacon.is-reference')).to_have_count(1)
            page.click('#toggleBenchmarkBtn')
            expect(find('.pair-bar')).to_have_count(5)
            page.click('#toggleBenchmarkBtn')
            page.click('#htab-depart')
            expect(find('.star-beacon.is-reference')).to_have_count(0)
            if station.get('anchorNote'):
                expect(find('#anchorNote')).to_have_text(station['anchorNote'])
            find('#departQrCard img').scroll_into_view_if_needed()
            page.wait_for_function("document.querySelector('#departQrCard img').naturalWidth > 0")
            expect(find('#visitPlace')).to_have_text(station['resolvedPoi']['name'])
            expect(find('#visitAddress')).to_contain_text(station['resolvedPoi']['address'])
            actions = find('#dispatchActionGrid > *')
            expect(actions).to_have_count(3)
            name = station['resolvedPoi']['name']
            query = point_query(actions.first, '/navigation', station['coordinates'], name)
            assert 'from' not in query and query['mode'] == ['car']
            for link in [actions.last, find('#visitPlace a'), find('#visitAddress a'), find('#deckDualPlace a')]:
                point_query(link, '/marker', station['coordinates'], name)
            if station.get('legFromPrev'):
                query = point_query(find('#collisionGauge a'), '/navigation', station['coordinates'], name)
                assert list(map(float, query['from'][0].split(',')[:2])) == chapter['events'][index - 1]['coordinates']
            actions.nth(1).click()
            expect(find('#tripDialog strong')).to_contain_text(name)
            expect(find('#tripDialog img')).to_have_attribute('src', './assets/qr/taxi-' + station['id'] + '.svg')
            page.wait_for_function("document.querySelector('#tripDialog img')?.naturalWidth > 0")
            page.keyboard.press('Escape')
            find('#departQrCard .cta-gold').click()
            expect(find('#tripDialog .poi-item')).to_have_count(len(chapter['events']))
            page.click('#tripDialog header button')
            page.click('#htab-story')
        chapter_quizzes = sum(1 for e in chapter['events'] if e.get('quiz'))
        expect(find('#medalCountText')).to_have_text(f'{chapter_quizzes}/{chapter_quizzes}')
    page.click('#reopenOvertureBtn')
    page.click('#enterDirectBtn')
    expect(find('#deckStationTitle')).to_have_text(chapters[-1]['events'][-1]['title'])


def verify_flow_chart(page, events, slots, day):
    expect(page.locator('.flow-head button[aria-pressed="true"]')).to_have_text(day)
    rows = page.locator('button.flow-row')
    expect(rows).to_have_count(len(events))
    displayed = rows.evaluate_all("""rows => rows.map(row => [
        row.dataset.station, row.firstChild.textContent, row.querySelector(':scope > b').textContent,
        row.lastChild.textContent.replaceAll(' ', ''), parseFloat(row.querySelector('i b').style.width)
    ])""")
    # A shared axis prevents a lower holiday maximum from appearing unchanged.
    maximum = max(float(value) for event in events for value in
                  re.findall(r'(?:工作日|节假日|周末)日均约([\d.]+)万人次', slots[event['id']]['heatLevel']))
    expect(page.locator('#flowKey')).to_contain_text(day)
    spots = page.evaluate("""Array.from(testMap.heat, m => [m.position, m.content.dataset.value,
         m.content.style.getPropertyValue('--heat'), m.visible, getComputedStyle(m.content).backgroundImage])""")
    assert len(spots) == len(events), spots
    for event, row, (center, value, color, visible, gradient) in zip(events, displayed, spots, strict=True):
        assert center == event['coordinates'] and visible, (event['id'], center, visible)
        assert row[2] == value and "radial-gradient" in gradient
        assert color == ['#008acc','#009771','#eab800','#f07714','#d72c2c'][min(4, int(5*(float(value)/maximum)**0.5))]
    for event, (key, place, value, peak, percent) in zip(events, displayed, strict=True):
        assert key == event['id'] and place == event['ancientPlace']
        # Match the supplied wording directly to catch rounding and day/peak mix-ups.
        assert f'{day}日均约{value}万人次' in slots[key]['heatLevel'], (key, day, value)
        assert f'{day}峰值{peak}' in slots[key]['peakHours'], (key, day, peak)
        assert abs(percent - 100 * float(value) / maximum) < 0.001, (key, day, percent)


def verify_qianyu(page, chapters):
    find = page.locator
    slots = json.loads(REPORTS.read_text(encoding='utf-8'))['slots']
    events = chapters[0]['events']
    assert set(slots) == {e['id'] for c in chapters for e in c['events']}
    find('.glider-tab').first.click()
    expect(find('#flowCount')).to_be_visible()
    expect(find('#flowCount')).to_have_text('8/8')
    expect(find('#qianyuJump')).to_contain_text('工作日日均约 2.22 万人次')
    expect(find('#qianyuJump')).to_contain_text('17 时高峰')
    find('#qianyuJump').click()
    expect(find('#htab-radar')).to_have_attribute('aria-selected', 'true')
    expect(find('#qianyuSlotState')).to_have_text('用户提供 · 来源待核')
    expect(find('.flow-stats strong')).to_have_text(['2.22', '2.40'])
    expect(find('.flow-stats div > span:last-child')).to_have_text(['高峰 17 时', '高峰 15 时'])
    verify_flow_chart(page, events, slots, '工作日')
    expect(find('.site-study table')).to_contain_text('+8.1%')
    expect(find('.site-picks')).to_contain_text('怎么取舍')
    find('.flow-head button').filter(has_text='节假日').click()
    verify_flow_chart(page, events, slots, '节假日')
    expect(find('#qianyuJump')).to_contain_text('节假日日均约 2.40 万人次')
    expect(find('#qianyuJump')).to_contain_text('15 时高峰')

    target = events[3]
    find(f'button.flow-row[data-station="{target["id"]}"]').click()
    expect(find('button.flow-row[aria-current]')).to_have_attribute('data-station', target['id'])
    expect(find('#deckStationTitle')).to_have_text(target['title'])
    expect(find('.star-beacon.is-active')).to_contain_text(target['ancientPlace'])
    expect(find('.flow-stats strong')).to_have_text(['1.20', '1.66'])
    expect(find('#qianyuJump')).to_contain_text('节假日日均约 1.66 万人次')
    counts = target['spatialInsight']['poiCounts']
    expected = [str(counts[key]) for key in ('cultureAndRelics', 'dining', 'teaAndCafe', 'hotel', 'transitStops')]
    facilities = find('#precisionMeterRows .pair-bar:first-child > span')
    expect(facilities).to_have_text(expected)

    find('.glider-tab').last.click()
    expect(find('#flowCount')).to_have_text('5/5')
    expect(find('#qianyuJump')).to_contain_text('工作日日均约 3.88 万人次')
    expect(find('#qianyuSlotState')).to_have_text('用户提供 · 来源待核')
    verify_flow_chart(page, chapters[1]['events'], slots, '工作日')
    expect(find('.site-study table')).to_contain_text('42.03%')
    expect(find('.site-study table')).to_contain_text('85.94%')
    find('.site-study select').last.select_option('transitStops')
    expect(find('.site-picks button').first).to_contain_text('26 条')
    find('.flow-head button').filter(has_text='周末').click()
    expect(find('.site-picks')).to_have_count(0)
    expect(find('.scope-warning').first).to_contain_text('分组待核')
    verify_flow_chart(page, chapters[1]['events'], slots, '周末')
    expect(find('button.age-row')).to_have_count(5)
    find('button.age-row').last.click()
    expect(find('.flow-stats strong')).to_have_text(['3.81', '3.86'])
    expect(find('button.age-row').last).to_have_attribute('aria-current', 'true')
    expect(find('button.age-row').last).to_be_in_viewport()
    page.click('#openQianyuModalBtn')
    text = find('#qianyuPasteBox').input_value()
    assert text.startswith('{\n  "sushi-') and len(json.loads(text)) == 5
    page.click('#injectQianyuBtn')
    expect(find('#importReceipt')).to_contain_text('与现有数据相同')
    slots = {e['id']: slots[e['id']] for e in events}

    # Cross-chapter import. Markup stays literal and cannot overwrite the POI counts.
    page.click('#openQianyuModalBtn')
    find('#qianyuPasteBox').fill('{}')
    page.click('#injectQianyuBtn')
    expect(find('#qianyuModalStatus')).to_contain_text('失败')
    sample = {target['id']: {'peakHours': 'Test <em>12:00</em>', 'poiCounts': {'dining': 999999}}}
    find('#qianyuPasteBox').fill(json.dumps(sample))
    page.click('#injectQianyuBtn')
    expect(find('#deckStationTitle')).to_have_text(target['title'])
    expect(find('#importReceipt')).to_have_text('已导入 1 站 · 刘备卷本机已有 1/8 站 · 1 站有变化')
    expect(find('.flow-source summary')).to_have_text('高峰时段')
    expect(find('.flow-source details[open] p')).to_have_text('Test <em>12:00</em>')
    expect(find('.flow-source em')).to_have_count(0)
    expect(facilities).to_have_text(expected)

    page.click('#openQianyuModalBtn')
    find('#qianyuPasteBox').fill(json.dumps(slots, ensure_ascii=False))
    page.click('#injectQianyuBtn')
    expect(find('#importReceipt')).to_be_visible()
    expect(find('#importReceipt')).to_have_text('已导入 8 站 · 刘备卷本机已有 8/8 站 · 1 站有变化')
    expect(find('#qianyuSlotState')).to_have_text('本机导入 · 来源待核')
    verify_flow_chart(page, events, slots, '节假日')
    expect(facilities).to_have_text(expected)
    page.click('#openQianyuModalBtn')
    find('#qianyuPasteBox').fill('```json\n' + json.dumps(slots, ensure_ascii=False) + '\n```')
    page.click('#injectQianyuBtn')
    expect(find('#importReceipt')).to_contain_text('与现有数据相同')
    verify_flow_chart(page, events, slots, '节假日')
    page.click('#openQianyuModalBtn')
    page.click('#clearQianyuBtn')
    expect(find('#qianyuModalStatus')).to_contain_text('恢复作品数据')
    assert len(json.loads(find('#qianyuPasteBox').input_value())) == 8
    assert page.evaluate("Object.keys(JSON.parse(localStorage.getItem('gh-qianyu-v3'))).length") == 5
    page.click('#closeQianyuModalBtn')
    expect(find('#importReceipt')).to_be_hidden()
    expect(find('#qianyuSlotState')).to_have_text('用户提供 · 来源待核')
    expect(find('#flowCount')).to_have_text('8/8')
    expect(find('.flow-stats strong')).to_have_text(['1.20', '1.66'])
    expect(find('#qianyuJump')).to_contain_text('节假日日均约 1.66 万人次')
    expect(facilities).to_have_text(expected)
    page.click('#htab-story')


def verify_direct_flow(page, chapters):
    find = page.locator
    pending = []
    first = chapters[0]['events'][0]
    route = '**/data/qianyu.json'
    hold = lambda r: pending.append(r)
    page.route(route, hold)
    with page.expect_request(route):
        page.goto(URL + '?station=' + first['id'] + '&view=flow', wait_until='domcontentloaded')
    expect(find('#htab-radar')).to_have_attribute('aria-selected', 'true')
    expect(find('#deckStationTitle')).to_have_text(first['title'])
    verify_lens(page, 'street', '街道')
    page.click('#openQianyuModalBtn')
    # A manual import has priority even before the built-in reports arrive.
    sample = {first['id']: {'heatLevel': '低。2026-12-15至2026-12-21，半径1公里。节假日日均约3.05万人次。'}}
    find('#qianyuPasteBox').fill(json.dumps(sample))
    page.click('#injectQianyuBtn')
    expect(find('.flow-stats strong')).to_have_text('3.05')
    expect(find('#qianyuJump')).to_contain_text('节假日日均约 3.05 万人次')
    expect(find('#importReceipt')).to_have_text('已导入 1 站 · 刘备卷本机已有 1/8 站')
    pending[0].continue_()
    page.unroute(route, hold)
    expect(find('#flowCount')).to_have_text('8/8')
    expect(find('#importReceipt')).to_be_visible()
    expect(find('.flow-head button').first).to_be_disabled()
    expect(find('.flow-head button').last).to_have_attribute('aria-pressed', 'true')
    expect(find('button.flow-row')).to_have_count(8)
    expect(find('button.flow-row[aria-current] > b')).to_have_text('3.05')
    page.reload()
    expect(find('button.flow-row[aria-current] > b')).to_have_text('3.05')
    page.click('#openQianyuModalBtn')
    page.click('#clearQianyuBtn')
    page.click('#closeQianyuModalBtn')
    expect(find('button.flow-row[aria-current] > b')).to_have_text('2.22')
    expect(find('#importReceipt')).to_be_hidden()
    find('.phase-chip').nth(1).click()
    assert page.evaluate('testMap.targets.length') == 1
    page.click('#openQianyuModalBtn')
    slots = json.loads(REPORTS.read_text(encoding='utf-8'))['slots']
    find('#qianyuPasteBox').fill(json.dumps(slots, ensure_ascii=False))
    page.click('#injectQianyuBtn')
    expect(find('.phase-chip').first).to_have_attribute('aria-pressed', 'true')
    assert page.evaluate('testMap.targets.length') == len(chapters[0]['events'])
    verify_flow_chart(page, chapters[0]['events'], slots, '工作日')

    # Optional overlay failures must never lose the report, map, or import.
    page.evaluate('() => { window.baseMarker = AMap.Marker }')
    for fault in ['constructor(options) { super(options); throw Error() }',
                  'show() { throw Error() }', 'getContent() { throw Error() }']:
        page.click('#htab-story')
        page.evaluate('() => { AMap.Marker = class extends baseMarker { ' + fault + ' } }')
        page.click('#openQianyuModalBtn')
        page.click('#injectQianyuBtn')
        expect(find('#qianyuModal')).to_be_hidden()
        expect(find('#importReceipt')).to_contain_text('与现有数据相同')
        expect(find('button.flow-row')).to_have_count(8)
        expect(find('#flowKey')).to_be_hidden()
        assert page.evaluate('testMap.heat.size') == 0
        verify_lens(page, 'street', '街道')
    page.evaluate('() => { AMap.Marker = baseMarker }')
    page.click('#openQianyuModalBtn')
    page.click('#clearQianyuBtn')
    page.click('#closeQianyuModalBtn')
    verify_flow_chart(page, chapters[0]['events'], slots, '工作日')

    # A single text-only update in a whole-chapter file should be easy to find.
    target = chapters[0]['events'][6]
    change = '补充说明，请在出发前核实开放时间。'
    slots[target['id']]['commercialOpportunity'] = change
    page.click('#openQianyuModalBtn')
    with page.expect_file_chooser() as chooser:
        page.click('#selectQianyuFile')
    chooser.value.set_files({'name': '千舆.txt', 'mimeType': 'text/plain',
                             'buffer': json.dumps(slots, ensure_ascii=False).encode('utf-8-sig')})
    expect(find('#qianyuModalStatus')).to_contain_text('已读取 千舆.txt')
    page.click('#injectQianyuBtn')
    expect(find('#deckStationTitle')).to_have_text(target['title'])
    expect(find('#importReceipt')).to_contain_text('1 站有变化')
    expect(find('#importReceipt button')).to_contain_text('查看配套与建议')
    page.click('#importReceipt button')
    expect(find('.flow-source details[open] p')).to_have_text(change)
    expect(find('.flow-source details[open] summary')).to_be_in_viewport()

    # A format example saved by the old application must not mask real reports.
    page.evaluate('''() => {
        const slots = JSON.parse(localStorage.getItem('gh-qianyu-v3'));
        slots['zhuo-161'] = { source: 'demo', heatLevel: '示例' };
        localStorage.setItem('gh-qianyu-v3', JSON.stringify(slots));
    }''')
    page.reload()
    expect(find('#qianyuSlotState')).to_have_text('用户提供 · 来源待核')
    expect(find('button.flow-row')).to_have_count(8)
    find('button.flow-row').nth(6).click()
    expect(find('#qianyuSlotState')).to_have_text('本机导入 · 来源待核')
    expect(find('.flow-source details').last.locator('p')).to_have_text(change)
    page.click('#openQianyuModalBtn')
    page.click('#clearQianyuBtn')
    page.click('#closeQianyuModalBtn')
    page.goto(URL + '?station=bogus&view=flow')
    expect(find('#overtureVeil')).to_be_visible()
    expect(find('#reader')).to_be_hidden()
    page.goto(URL)


def verify_layout(page):
    for width, height in [(1366, 768), (1024, 768), (768, 1024), (390, 844),
                          (375, 667), (320, 568), (844, 390)]:
        page.set_viewport_size({'width': width, 'height': height})
        page.locator('.glider-tab').first.click()
        for _ in range(6):
            page.click('#nextStationBtn')
            if height > 500:
                expect(page.locator('.star-stop[aria-current]')).to_be_in_viewport(ratio=0.95)
        if width <= 390:
            page.click('#openQianyuModalBtn')
            expect(page.locator('#selectQianyuFile')).to_be_in_viewport(ratio=1)
            expect(page.locator('#injectQianyuBtn')).to_be_in_viewport(ratio=1)
            assert page.locator('#qianyuModal').evaluate('e => e.scrollWidth <= e.clientWidth + 1')
            page.click('#closeQianyuModalBtn')
        for tab in ['radar', 'depart', 'story']:
            page.click('#htab-' + tab)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (width, tab)
            assert page.locator('#deckScroller').evaluate('e => e.scrollWidth <= e.clientWidth + 1'), (width, tab)


def verify_loca_errors(page):
    # Throw during both animation and cleanup. Neither may disable the base map.
    stub = """
        window.locaEvents = [];
        function record(name) {
            locaEvents.push(name);
            if (name === window.locaFault || name === 'destroy') throw Error('Loca ' + name);
        }
        class Layer { setStyle() {} setSource() {} }
        window.Loca = {
            Container: class {
                animate = { start: () => record('start'), stop: () => record('stop') };
                add() {}
                destroy() { record('destroy'); }
            },
            GeoJSONSource: class {}, PulseLineLayer: Layer, ScatterLayer: Layer,
        };
    """
    find = page.locator
    for fault in ('start', 'stop'):
        page.route('https://webapi.amap.com/loca?*', lambda route: route.fulfill(
            body=stub, content_type='application/javascript'), times=1)
        page.reload()
        page.evaluate('fault => window.locaFault = fault', fault)
        find('.route-slate').first.click()
        page.wait_for_function("window.locaEvents?.includes('start')")
        verify_lens(page, 'street', '街道')
        page.evaluate('window.initialMap = testMap')
        find('#reopenOvertureBtn').click()
        expect(find('#enterDirectBtn')).to_be_visible()
        find('#enterDirectBtn').click()
        verify_lens(page, 'street', '街道')
        assert page.evaluate('initialMap === testMap')
        events = page.evaluate('locaEvents')
        assert fault in events and events.count('destroy') == 1, events


def verify_slow_sdk(page):
    find = page.locator
    pending = []

    def hold_sdk(route):
        pending.append(route)
        if len(pending) > 1:
            serve_map_stub(route)

    page.route(MAP_URL, hold_sdk)
    for return_to_cover in (False, True):
        pending.clear()
        with page.expect_request(MAP_URL):
            page.reload(wait_until='domcontentloaded')
            find('.route-slate').first.click()
        expect(find('#amapWorld')).to_have_attribute('aria-busy', 'true')
        if return_to_cover:
            find('#reopenOvertureBtn').click()
        else:
            page.clock.fast_forward(26000)
            expect(find('#retryMapBtn')).to_be_visible()
            find('#retryMapBtn').click()
            expect(find('#amapWorld')).to_have_attribute('aria-busy', 'true')

        # One browser request can still be executed by two script elements.
        serve_map_stub(pending[0])
        page.wait_for_function('!!window.AMap')
        if return_to_cover:
            assert not page.evaluate('!!window.testMap')
            find('#enterDirectBtn').click()
        verify_lens(page, 'street', '街道')
        assert len(pending) == 1 and page.evaluate('sdkRuns') == 1
    page.unroute(MAP_URL, hold_sdk)


def verify_recovery(page, chapters):
    find = page.locator
    page.set_viewport_size({'width': 390, 'height': 844})

    def block_sdk(route):
        route.abort()

    page.route(MAP_URL, block_sdk)
    page.reload()
    find('.route-slate').first.click()
    expect(find('#retryMapBtn')).to_be_visible()
    expect(find('#mapMessage')).to_contain_text('高德')
    expect(find('#amapWorld .star-beacon')).to_have_count(0)
    expect(find('#vectorWorldFallback, #vectorWorldSvg')).to_have_count(0)
    page.unroute(MAP_URL, block_sdk)
    find('#retryMapBtn').click()
    verify_lens(page, 'street', '街道')
    expect(find('.star-beacon.is-active')).to_have_count(1)

    verify_loca_errors(page)
    page.clock.install()
    verify_slow_sdk(page)

    # Simulate a hung base map and a late completion from the discarded instance.
    page.reload()
    page.evaluate('window.holdMapComplete = true')
    find('.route-slate').first.click()
    page.wait_for_function('!!window.testMap')
    page.clock.fast_forward(26000)
    expect(find('#retryMapBtn')).to_be_visible()
    page.evaluate('window.previousMap = testMap')
    find('#retryMapBtn').click()
    page.wait_for_function('testMap !== previousMap')
    find('.glider-tab').last.click()
    find('#nextStationBtn').click()
    find('[data-set-lens=satellite]').click()
    page.evaluate('previousMap.complete()')
    expect(find('#mapStatus')).to_be_visible()
    page.evaluate('window.holdSatellite = true; testMap.complete()')
    expect(find('#satelliteNotice')).to_be_visible()
    page.clock.fast_forward(11000)
    expect(find('#satelliteNotice')).to_contain_text('重试')
    page.evaluate('window.oldSatellite = testMap.satellite; window.holdSatellite = false')
    find('#satelliteNotice').click()
    assert page.evaluate('testMap.satellite !== oldSatellite && !testMap.layers.includes(oldSatellite)')
    expect(find('#satelliteNotice')).to_be_hidden()
    verify_lens(page, 'satellite', '卫星')
    expect(find('.star-beacon.is-active')).to_contain_text(chapters[-1]['events'][1]['ancientPlace'])

    page.route(CONFIG_URL, lambda route: route.fulfill(
        body='window.__AMAP_RUNTIME_CONFIG__={}', content_type='application/javascript'))
    page.reload()
    find('.route-slate').first.click()
    expect(find('#retryMapBtn')).to_be_visible()
    expect(find('#mapMessage')).to_contain_text('AMAP_JSAPI_KEY')
    expect(find('#vectorWorldFallback, #vectorWorldSvg')).to_have_count(0)
    assert not page.evaluate('!!window.testMap')

    page.route('**/data/chapters.json', lambda route: route.abort())
    page.reload()
    expect(find('#coverError')).to_be_visible()


def verify_guide(page, chapters):
    find = page.locator
    page.goto(URL + '?view=guide')
    for index, station in enumerate([chapters[0]['events'][4], chapters[1]['events'][2]]):
        for tab in ['story', 'radar', 'depart']:
            page.set_viewport_size({'width': [1440, 320][index], 'height': [900, 568][index]})
            expect(find('#guide')).to_be_visible()
            find('.guide-choices button').nth(index).click()
            expect(find('#guide picture img')).to_be_visible()
            expect(find('#guide [data-tab=story] img')).to_have_attribute('src', station['mediaUrl'])
            page.wait_for_function("Array.from(document.querySelectorAll('#guide img:not([loading=lazy])')).every(i => i.naturalWidth > 0)")
            expect(find('.guide-scene img')).to_have_count(3)
            assert find('.guide-passes > div').evaluate_all('''panels => panels.every(panel => {
                const title = panel.querySelector('strong').getBoundingClientRect();
                const art = panel.querySelector('.guide-scene').getBoundingClientRect();
                return art.top > title.top && art.left < title.left + title.width / 2 && art.height > 100;
            })''')
            expect(find('#guide ol li')).to_have_count(3)
            expect(find('#guide ol li span')).to_have_text(['一', '二', '三'])
            expect(find('.guide-passes strong')).to_have_text(['史 × 地', '古 × 今', '图 × 行'])
            expect(find('.guide-passes h4')).to_have_text(['历史与地理的结合', '古代与今天的对比', '课堂与实地的连接'])
            expect(find('#guide h3').first).to_have_text('灵魂三问')
            expect(find('#guide h3').last).to_contain_text('家乡')
            expect(find('#guide .guide-choices [aria-pressed=true]')).to_contain_text(station['ancientPlace'])
            expect(find('#guidePrompt')).to_contain_text(['刘备', '苏轼'][index])
            assert find('#guide').evaluate('e => e.scrollWidth <= e.clientWidth + 1')
            target = f'#guide [data-tab="{tab}"]'
            page.click(target + (' .guide-scene' if index else ' .guide-case'))
            expect(find('#deckStationTitle')).to_have_text(station['title'])
            expect(find('#htab-' + tab)).to_have_attribute('aria-selected', 'true')
            if tab == 'radar':
                expect(find('.flow-inquiry')).to_contain_text(chapters[index]['protagonist']['name'])
            if tab == 'depart':
                expect(find('#visitAddress')).to_contain_text(station['resolvedPoi']['address'])
            page.click('#reopenOvertureBtn')
            page.click('#showGuide')
    page.click('#guide [data-section="compare"]')
    assert find('#compare').evaluate('e => Math.abs(e.getBoundingClientRect().top - document.querySelector("#guide header").offsetHeight) < 2')
    expect(find('#guideRows button')).to_have_count(13)
    expect(find('#guideResult')).to_contain_text('73.4')
    find('.guide-switch button').last.click()
    expect(find('#guideRows button:visible')).to_have_count(5)
    find('.guide-switch button').first.click()
    expect(find('#guideRows button:visible')).to_have_count(8)
    assert find('#compare').evaluate('e => e.offsetHeight + document.querySelector("#guide header").offsetHeight <= innerHeight')
    page.click('#guideRows [data-visit="chengdu-214"]')
    expect(find('#hpanel-radar')).to_be_visible()
    expect(find('#deckStationTitle')).to_have_text(chapters[0]['events'][6]['title'])
    expect(find('.flow-inquiry')).to_contain_text('锦里')
    page.click('#reopenOvertureBtn')
    page.click('#showGuide')
    page.click('#guideCreate')
    expect(find('#studioResult')).to_contain_text('3 站')
    page.click('#leaveStudio')


def verify_studio(page):
    page.goto(URL + '?view=skill')
    find = page.locator
    expect(find('#studioResult')).to_contain_text('3 站')
    expect(find('#stopEditor')).to_be_visible()
    template = json.loads(find('#draft').input_value())
    page.set_viewport_size({'width': 1280, 'height': 720})
    page.click('#stopEditor summary')
    expect(find('#stopEditor details textarea')).to_be_in_viewport(ratio=0.99)
    find('.stop-list button').nth(1).click()
    expect(find('#stopEditor details')).to_have_attribute('open', '')
    for i in [1, 2, 0]:
        find('.stop-pages button').nth(i).click()
        expect(find(f'#writing-{i}')).to_be_visible()
        assert find('#stopEditor').evaluate('e=>e.scrollHeight <= e.clientHeight + 1')
    find('.stop-list button').first.click()
    for width in (320, 390, 768, 1440):
        page.set_viewport_size({'width': width, 'height': 850})
        assert find('#studio').evaluate('e => e.scrollWidth <= e.clientWidth + 1')
    page.click('#readStory')
    expect(find('.star-beacon')).to_have_count(3)
    expect(find('#deckMediaBox')).to_be_hidden()
    expect(find('#medalOrb')).to_be_hidden()
    page.click('#htab-radar')
    expect(find('#sec-pentagon')).to_be_visible()
    expect(find('#nearbyAnchorList a')).to_have_count(6)
    expect(find('.flow-inquiry')).to_contain_text(template['events'][0]['inquiry'])
    page.click('#openQianyuModalBtn')
    assert len(json.loads(find('#qianyuPasteBox').input_value())) == 3
    page.click('#closeQianyuModalBtn')
    find('.star-stop').last.click()
    page.click('.glider-tab-skill')
    template['events'].pop()
    template['events'][0]['year'] = -35
    template['events'][0]['coordinates'] = [109.57, 31.04]
    template['name'] = '小舟'
    template.pop('id')
    page.click('#jsonMode')
    find('#draft').fill(json.dumps(template, ensure_ascii=False))
    page.click('#saveStory')
    expect(find('#studioResult')).to_contain_text('已保存')
    page.click('#readStory')
    expect(find('.star-beacon')).to_have_count(2)
    expect(find('.star-stop').first).to_contain_text('前35')
    expect(find('#chapterShortRef')).to_contain_text('小舟')
    page.click('#htab-radar')
    expect(find('#sec-pentagon')).to_be_hidden()
    page.click('#reopenOvertureBtn')
    page.reload()
    page.click('#createStory')
    expect(find('#studioResult')).to_contain_text('3 站')
    find('#storyLibrary').select_option(label='沿江见闻 · 小舟')
    expect(find('#studioResult')).to_contain_text('小舟')
    assert json.loads(find('#draft').input_value()) == template
    page.click('#readStory')
    find('.glider-tab').last.click()
    expect(find('#flowCount')).to_have_text('5/5')
    expect(find('#deckMediaBox')).to_be_visible()


def main():
    chapters = json.loads(DATA.read_text(encoding='utf-8'))['chapters']
    errors = []
    local_only = urlsplit(URL).hostname in ('127.0.0.1', 'localhost')
    with sync_playwright() as pw:
        args = ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] if local_only else []
        browser = pw.chromium.launch(channel='chrome', args=args)
        page = browser.new_page(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce')
        page.set_default_timeout(10000 if not local_only else 5000)
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.on('response', lambda r: errors.append((urlsplit(r.url).path, r.status)) if r.status >= 400 else None)
        removed = {'paper-map.js', 'relief.webp', 'waterways.svg'}
        page.on('request', lambda req: errors.append('Removed map asset requested')
                if urlsplit(req.url).path.split('/')[-1] in removed else None)
        page.route(CONFIG_URL, lambda route: route.fulfill(
            body="window.__AMAP_RUNTIME_CONFIG__={key:'test-only'}", content_type='application/javascript'))
        # Simulate optional Loca being unavailable. The base map must remain usable.
        page.route('https://webapi.amap.com/**', lambda route: route.abort())
        page.route(MAP_URL, serve_map_stub)
        verify_reader(page, chapters)
        verify_qianyu(page, chapters)
        verify_layout(page)
        verify_direct_flow(page, chapters)
        verify_guide(page, chapters)
        verify_studio(page)
        verify_recovery(page, chapters)
        browser.close()
    assert not errors, errors
    print('Atlas smoke checks passed (simulated JSAPI, no live AMap calls).')


if __name__ == '__main__':
    main()
