"""Qianyu bundled snapshot and optional offline workbook checks."""
import json
from pathlib import Path
import runpy
import unittest


SCRIPT = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts/build-qianyu-evidence.py'))
RECORDS = json.loads(SCRIPT['OUTPUT'].read_text(encoding='utf-8'))

# Independent totals from the profile overview and each POI analysis overview.
CONTROLS = {
    'zhuo-161': (21400, 51),
    'xuzhou-194': (442417, 2259),
    'xuchang-198': (330331, 2648),
    'xinye-201': (18268, 34),
    'changban-208': (117353, None),
    'gongan-209': (137392, 1498),
    'chengdu-214': (934271, 1943),
    'baidi-223': (13198, 11),
    'sushi-hangzhou-1071': (69437, 133),
    'sushi-mizhou-1075': (225200, 861),
    'sushi-huangzhou-1082': (66828, 261),
    'sushi-huizhou-1094': (219331, 373),
    'sushi-danzhou-1097': (27201, 78)
}


class QianyuEvidenceTests(unittest.TestCase):
    @unittest.skipUnless(SCRIPT['SOURCE'].is_dir(), '未安装原始千舆 Excel')
    def test_source_matches_bundled_snapshot(self):
        self.assertEqual(SCRIPT['build'](), RECORDS)

    def test_profile_fields_and_dates(self):
        self.assertEqual(RECORDS.keys(), CONTROLS.keys())
        for station, (devices, _) in CONTROLS.items():
            with self.subTest(station=station):
                record = RECORDS[station]
                self.assertEqual(set(record), {'profile', 'poi'})
                p = record['profile']
                fields = {'age', 'gender', 'cities', 'workTravel', 'holidayTravel'}
                self.assertEqual(set(p), fields | {'start', 'end', 'devices'})
                self.assertEqual((p['start'], p['end']), ('2026-12-15', '2026-12-21'))
                self.assertEqual(p['devices'], devices)
                self.assertEqual(len(p['age']), 10)
                for key in fields:
                    self.assertAlmostEqual(sum(p[key].values()), 100, delta=0.06)

    def test_percentage_units_and_poi_categories(self):
        hz = RECORDS['sushi-hangzhou-1071']
        p = hz['profile']
        self.assertEqual(p['gender']['女'], 42.4)
        self.assertEqual(p['age']['25-29岁'], 29.49)
        self.assertEqual(p['cities']['杭州市'], 42.03)
        self.assertEqual(p['workTravel']['地铁'], 28.87)
        self.assertEqual(p['holidayTravel']['地铁'], 27.57)
        self.assertEqual(hz['poi']['groups'], {'餐饮': 7, '购物': 2, '风景名胜': 124, '科教文化': 0})
        self.assertEqual(RECORDS['xuchang-198']['poi']['groups'], {'餐饮': 1101, '购物': 1449, '住宿': 98})

    def test_poi_scope_and_missing_report(self):
        for station, (_, total) in CONTROLS.items():
            with self.subTest(station=station):
                poi = RECORDS[station]['poi']
                if total is None:
                    self.assertIsNone(poi)
                    continue
                scope = ('2026-12-24', 111) if station.startswith('sushi-') else ('2026-12-23', 158)
                self.assertEqual((poi['date'], poi['codeCount']), scope)
                self.assertEqual(poi['radius'], 1000)
                self.assertEqual(poi['total'], total)
                self.assertEqual(sum(poi['groups'].values()), total)

    def test_rejects_partial_or_duplicate_percentages(self):
        for raw in ('杭州市:42.03%', '杭州市:50%,杭州市:50%', '杭州市:101%,其他:-1%'):
            with self.assertRaises(ValueError):
                SCRIPT['percent_values']('常驻城市', [('TOP50(名称:占比)', raw)])

    def test_rejects_unmatched_or_ambiguous_poi_centers(self):
        event = {'id': 'x', 'coordinates': [120, 30]}
        for events in ([], [event, event]):
            with self.assertRaisesRegex(ValueError, '无法唯一匹配站点'):
                SCRIPT['poi_summary']({'分析概览': [['location', '120,30']]}, events)


if __name__ == '__main__':
    unittest.main()
