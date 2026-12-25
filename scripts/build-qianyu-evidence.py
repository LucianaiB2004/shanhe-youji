"""Build station aggregates offline from Qianyu Excel reports using the standard library."""

import argparse
from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
import posixpath
import re
import xml.etree.ElementTree as ET
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT.parent / '千舆数据'
DATA = ROOT / 'public/data'
OUTPUT = DATA / 'qianyu-evidence.json'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def rows(archive, sheet, strings):
    """Only read A:D, preserving empty columns and merged group headings."""
    for row in ET.fromstring(archive.read(sheet)).findall('{*}sheetData/{*}row'):
        values = [''] * 4
        for cell in row.findall('{*}c'):
            ref = cell.get('r', '')
            if not re.fullmatch(r'[A-D]\d+', ref):
                continue
            require(cell.find('{*}f') is None, f'{sheet} {ref} 含公式，请使用原始导出表')
            value = cell.findtext('{*}v', '')
            if cell.get('t') == 'inlineStr':
                value = ''.join(cell.itertext())
            elif cell.get('t') == 's':
                value = strings[int(value)]
            values[ord(ref[0]) - 65] = value.strip()
        if any(values):
            yield values


def sheets(path):
    with ZipFile(path) as archive:
        rels = ET.fromstring(archive.read('xl/_rels/workbook.xml.rels'))
        targets = {r.get('Id'): posixpath.normpath(posixpath.join('xl', r.get('Target'))).lstrip('/')
                   for r in rels if r.get('Type').endswith('/worksheet')}
        names = ET.fromstring(archive.read('xl/workbook.xml')).findall('{*}sheets/{*}sheet')
        strings = []
        if 'xl/sharedStrings.xml' in archive.namelist():
            strings = [''.join(item.itertext()) for item in ET.fromstring(archive.read('xl/sharedStrings.xml'))]
        result = {}
        for s in names:
            name = s.get('name')
            if name in ('POI 明细', '指标说明'):
                continue
            rel = s.get('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id')
            result[name] = list(rows(archive, targets[rel], strings))
        return result


def lookup(table, key):
    matches = [r[1] for r in table if r[0] == key]
    require(len(matches) == 1, f'字段 {key} 缺失或重复')
    return matches[0]


def percent_values(group, cells):
    """Two Qianyu formats: decimal ratio in C, or a list of name:percent pairs."""
    values = {}
    for key, raw in cells:
        if key.endswith('占比'):
            pairs = [(key.removesuffix('占比'), Decimal(raw) * 100)]
        else:
            pairs = []
            for item in raw.split(','):
                label, percent = item.rsplit(':', 1)
                require(percent.endswith('%'), f'{group} 的百分数缺少单位')
                pairs.append((label, Decimal(percent[:-1])))
        for label, value in pairs:
            require(label and label not in values, f'{group} 标签为空或重复')
            require(0 <= value <= 100, f'{group} 占比越界')
            values[label] = float(value)
    # Allow two-decimal rounding only. Do not rescale the observed percentages.
    require(abs(sum(values.values()) - 100) <= len(values) * 0.005 + 1e-8, f'{group} 占比不完整')
    return values


PROFILE_FIELDS = {
    '性别': 'gender', '年龄': 'age', '常驻城市': 'cities',
    '工作日出行交通偏好': 'workTravel', '节假日出行交通偏好': 'holidayTravel'
}
POI_GROUPS = {'05': '餐饮', '06': '购物', '10': '住宿', '11': '风景名胜', '14': '科教文化'}


def profiles(book):
    summary = book['画像汇总']
    start, end = (lookup(summary, key) for key in ('startTime', 'endTime'))
    dates = [datetime.strptime(x, '%Y%m%d').date().isoformat() for x in (start, end)]
    stations = [(r[1], int(r[2])) for r in summary if r[0].isdigit()]
    require(dates[0] <= dates[1], '时间范围错误')
    require(len(stations) == int(lookup(summary, '范围数量')), '画像站点数量不符')
    for station, devices in stations:
        table = book[station]
        require(lookup(table, '时间范围') == f'{start} ~ {end}', f'{station} 时间范围不符')
        fields = defaultdict(list)
        group = ''
        for heading, key, value, _ in table:
            group = heading or group
            if group in PROFILE_FIELDS or group == '总览':
                fields[group].append((key, value))
        require(devices >= 0 and devices == int(lookup(fields['总览'], '总设备数')), f'{station} 设备数不符')
        result = {'start': dates[0], 'end': dates[1], 'devices': devices}
        for label, field in PROFILE_FIELDS.items():
            result[field] = percent_values(label, fields[label])
        yield station, result


def poi_summary(book, events):
    summary = book['分析概览']
    center = tuple(map(float, lookup(summary, 'location').split(',')))
    matches = [e['id'] for e in events if tuple(e['coordinates']) == center]
    require(len(matches) == 1, f'POI 圆心 {center} 无法唯一匹配站点')
    dates = [re.match(r'数据日期：(\d+)年(\d+)月(\d+)日', r[0]) for r in summary if r[0].startswith('数据日期')]
    require(len(dates) == 1 and dates[0], 'POI 快照日期缺失或重复')
    radius = int(lookup(summary, 'radius'))
    require(radius > 0, '半径必须为正')
    codes = lookup(summary, 'categoryIds').split(',')
    require(len(set(codes)) == len(codes) and all(re.fullmatch(r'\d{6}', c) for c in codes),
            'POI 查询分类码重复或无效')
    groups = {POI_GROUPS[prefix]: 0 for prefix in sorted({code[:2] for code in codes})}
    counts = book['分类统计'][1:]
    require(len(counts) == int(lookup(summary, '分类总数（类）')), 'POI 分类数不符')
    for code, _, count, _ in counts:
        require(code in codes and count.isdigit(), 'POI 分类或数量错误')
        groups[POI_GROUPS[code[:2]]] += int(count)
    total = sum(groups.values())
    require(total == int(lookup(summary, 'POI 总计（个）')), 'POI 总量不符')
    return matches[0], {
        'date': date(*map(int, dates[0].groups())).isoformat(), 'radius': radius,
        'codeCount': len(codes), 'total': total, 'groups': groups
    }


def build(source=SOURCE):
    data = json.loads((DATA / 'chapters.json').read_text(encoding='utf-8'))
    events = [e for chapter in data['chapters'] for e in chapter['events']]
    ids = [e['id'] for e in events]
    require(len(ids) == len(set(ids)), '站点 ID 重复')
    people, places, seen = {}, {}, set()
    for path in sorted(source.glob('*.xlsx')):
        if path.name.startswith('~$'):
            continue
        digest = sha256(path.read_bytes()).digest()
        if digest in seen:
            continue
        seen.add(digest)
        book = sheets(path)
        if '画像汇总' in book:
            for station, profile in profiles(book):
                require(station in ids and station not in people, f'{station} 未知站点或重复画像')
                people[station] = profile
        elif '分类统计' in book and '分析概览' in book:
            station, poi = poi_summary(book, events)
            require(station not in places, f'{station} 存在多份 POI 统计')
            places[station] = poi
        else:
            raise ValueError(f'不支持的工作簿：{path.name}')
    require(people, '未读取到画像数据')
    require(places.keys() <= people.keys(), '存在无法关联画像的 POI 统计')
    return {key: {'profile': people[key], 'poi': places.get(key)} for key in ids if key in people}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, default=SOURCE)
    parser.add_argument('--check', action='store_true', help='核对已生成的 JSON，不写文件')
    args = parser.parse_args()
    records = build(args.source)
    content = json.dumps(records, ensure_ascii=False, indent=2) + '\n'
    if args.check:
        if OUTPUT.read_text(encoding='utf-8') != content:
            raise SystemExit('qianyu-evidence.json 与源表不一致')
    else:
        OUTPUT.write_bytes(content.encode('utf-8'))
    print(f'{len(records)} 站画像，{sum(x["poi"] is not None for x in records.values())} 站 POI 统计')
