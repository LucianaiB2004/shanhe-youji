"""Exercise the local preview in an isolated Chrome profile. No live AMap calls."""

import json
import sys
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8788/'
DATA = Path(__file__).resolve().parents[1] / 'public/data/chapters.json'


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
        page.wait_for_function("document.querySelector('#artFrame img')?.naturalWidth > 0")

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

    # Verify chronological vs uniform timeline scale and night reading mode.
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

    # Toggle night reading mode and back to street.
    find('[data-set-lens="cosmos"]').click()
    expect(find('html')).to_have_attribute('data-lens', 'cosmos')
    find('[data-set-lens="street"]').click()
    expect(find('html')).to_have_attribute('data-lens', 'street')
    find('#reopenOvertureBtn').click()


def verify_reader(page, chapters):
    find = page.locator
    page.goto(URL)
    expect(find('#appreciateBtn')).to_be_enabled()
    page.click('#showGuide')
    expect(find('#guide')).to_be_visible()
    page.keyboard.press('Escape')
    expect(find('#guide')).not_to_be_visible()
    verify_gallery_and_timeline(page, chapters)
    find('.route-slate').first.click()
    solved = 0
    for chapter_index, chapter in enumerate(chapters):
        if chapter_index:
            find('.glider-tab').nth(chapter_index).click()
        for index, station in enumerate(chapter['events']):
            find(f'[data-vnode="{index}"] .atlas-label').click()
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
            solved += 1

            page.click('#htab-radar')
            expect(find('.pair-bar')).to_have_count(10)
            find('#compareStations button').last.click()
            expect(find('.atlas-station.is-reference')).to_have_count(1)
            page.click('#toggleBenchmarkBtn')
            expect(find('.pair-bar')).to_have_count(5)
            page.click('#toggleBenchmarkBtn')
            page.click('#htab-depart')
            expect(find('.atlas-station.is-reference')).to_have_count(0)
            if station.get('anchorNote'):
                expect(find('#anchorNote')).to_have_text(station['anchorNote'])
            find('#departQrCard img').scroll_into_view_if_needed()
            page.wait_for_function("document.querySelector('#departQrCard img').naturalWidth > 0")
            actions = find('#dispatchActionGrid a')
            expect(actions).to_have_count(3)
            assert 'slon=' not in actions.nth(1).get_attribute('href')
            page.click('#htab-story')
        chapter_quizzes = sum(1 for e in chapter['events'] if e.get('quiz'))
        expect(find('#medalCountText')).to_have_text(f'{chapter_quizzes}/{chapter_quizzes}')
    page.click('#reopenOvertureBtn')
    page.click('#enterDirectBtn')
    expect(find('#deckStationTitle')).to_have_text(chapters[-1]['events'][-1]['title'])

    # Import a different chapter's station. The text must stay literal and locally labelled.
    target = chapters[0]['events'][3]
    page.click('#openQianyuModalBtn')
    find('#qianyuPasteBox').fill('{}')
    page.click('#injectQianyuBtn')
    expect(find('#qianyuModalStatus')).to_contain_text('失败')
    sample = {target['id']: {'peakHours': 'Test <em>12:00</em>'}}
    find('#qianyuPasteBox').fill(json.dumps(sample))
    page.click('#injectQianyuBtn')
    expect(find('#deckStationTitle')).to_have_text(target['title'])
    expect(find('#qianyuHoloContent')).to_contain_text('Test <em>12:00</em>')
    expect(find('#qianyuSlotState')).to_contain_text('待核')
    page.click('#openQianyuModalBtn')
    page.click('#clearQianyuBtn')
    page.click('#closeQianyuModalBtn')
    page.click('#htab-story')


def verify_layout(page):
    for width, height in [(1366, 768), (1024, 768), (768, 1024), (390, 844),
                          (375, 667), (320, 568), (844, 390)]:
        page.set_viewport_size({'width': width, 'height': height})
        page.locator('.glider-tab').first.click()
        for _ in range(6):
            page.click('#nextStationBtn')
            if height > 500:
                expect(page.locator('.star-stop[aria-current]')).to_be_in_viewport(ratio=0.95)
        for tab in ['radar', 'depart', 'story']:
            page.click('#htab-' + tab)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (width, tab)
            assert page.locator('#deckScroller').evaluate('e => e.scrollWidth <= e.clientWidth + 1'), (width, tab)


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
        if local_only:
            page.route('**/amap-runtime-config.js', lambda r: r.fulfill(
                body='window.__AMAP_RUNTIME_CONFIG__={}', content_type='application/javascript'))
        verify_reader(page, chapters)
        verify_layout(page)
        if local_only:
            # Test a failed online script separately from the working local experience.
            page.route('**/amap-runtime-config.js', lambda r: r.fulfill(
                body="window.__AMAP_RUNTIME_CONFIG__={key:'test-only'}", content_type='application/javascript'))
            page.route('https://webapi.amap.com/**', lambda r: r.abort())
            page.reload()
            page.locator('.route-slate').first.click()
            page.click('[data-set-lens=satellite]')
            expect(page.locator('#hudEngineTag')).to_contain_text('未就绪')
            expect(page.locator('[data-vnode]')).to_have_count(len(chapters[0]['events']))
            page.route('**/data/chapters.json', lambda r: r.abort())
            page.reload()
            expect(page.locator('#coverError')).to_be_visible()
        browser.close()
    assert not errors, errors
    print('Atlas smoke checks passed.')


if __name__ == '__main__':
    main()
