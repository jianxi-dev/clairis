#!/usr/bin/env python3
"""PPTX 真实样本台账扫描器（pptx-element-coverage / P0）。

只读扫描一个目录（默认 ~/Downloads）下的 *.pptx，聚合统计：
  - 可读 / 损坏不可读 / zip 条目数 >2000 被拒 的文件数
  - a:prstGeom/@prst 频次（出现次数 + 文件数），按频次降序取前 ~40
  - 含 a:custGeom / mc:AlternateContent（是否出现在 spTree 内）/ graphicData uri
    （table / diagram / chart / ole）/ p:oleObj 的文件数
  - 出现的图表类型（c:barChart / c:lineChart / c:pieChart 等）

约束：
  - 仅标准库（zipfile / re / pathlib / collections / argparse）。
  - 只读样本，绝不写入样本目录。
  - 输出仅聚合数字，不含任何私有文件名 / 路径 / 文本内容。
  - zip 条目上限 2000 与后端 MAX_ZIP_ENTRIES 一致，用于复现「条目超限」计数。

用法：
  python3 scripts/pptx-sample-ledger.py [目录] [--top N] [--json]
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import zipfile
from collections import Counter
from pathlib import Path

ZIP_ENTRY_LIMIT = 2000

PRST_RE = re.compile(r"<a:prstGeom\b[^>]*\bprst=\"([^\"]+)\"", re.IGNORECASE)
CUST_GEOM_RE = re.compile(r"<a:custGeom\b", re.IGNORECASE)
ALTERNATE_RE = re.compile(r"<mc:AlternateContent\b", re.IGNORECASE)
SPTREE_RE = re.compile(r"<p:spTree\b", re.IGNORECASE)
OLE_OBJ_RE = re.compile(r"<p:oleObj\b", re.IGNORECASE)
GRAPHIC_DATA_URI_RE = re.compile(
    r"<a:graphicData\b[^>]*\buri=\"([^\"]+)\"", re.IGNORECASE
)
# 图表族：c:barChart / c:lineChart / c:pieChart / c:areaChart / c:scatterChart ...
CHART_FAMILY_RE = re.compile(r"<c:([A-Za-z0-9]+Chart)\b", re.IGNORECASE)

SLIDE_PART_RE = re.compile(r"^ppt/slides/slide\d+\.xml$", re.IGNORECASE)
CHART_PART_RE = re.compile(r"^ppt/charts/chart\d+\.xml$", re.IGNORECASE)
DIAGRAM_PART_RE = re.compile(r"^ppt/diagrams/data\d+\.xml$", re.IGNORECASE)


def read_text(zf: zipfile.ZipFile, name: str) -> str | None:
    """读取 zip 条目为 UTF-8 文本；失败返回 None（不抛出）。"""
    try:
        raw = zf.read(name)
    except Exception:
        return None
    try:
        return raw.decode("utf-8", errors="replace")
    except Exception:
        return None


def classify_uri(uri: str) -> str:
    """把 graphicData uri 归一到 table / diagram / chart / ole / other。"""
    u = uri.lower()
    if u.endswith("/table"):
        return "table"
    if u.endswith("/diagram"):
        return "diagram"
    if u.endswith("/chart"):
        return "chart"
    if u.endswith("/ole"):
        return "ole"
    return "other"


def scan_file(path: Path) -> dict:
    """扫描单个 pptx，返回聚合事实（不含文件名）。"""
    facts = {
        "readable": False,
        "entry_limit_rejected": False,
        "prst": Counter(),
        "prst_files": Counter(),
        "cust_geom": False,
        "alternate": False,
        "alternate_in_sptree": False,
        "uri_kinds": Counter(),
        "uri_files": Counter(),
        "ole_obj": False,
        "chart_families": Counter(),
        "has_slide": False,
    }
    try:
        with zipfile.ZipFile(path) as zf:
            names = zf.namelist()
            if len(names) > ZIP_ENTRY_LIMIT:
                facts["entry_limit_rejected"] = True
                return facts
            slide_names = [n for n in names if SLIDE_PART_RE.match(n)]
            if not slide_names:
                # 无 slide 部件：视为不可读（结构不完整）
                return facts
            facts["has_slide"] = True
            facts["readable"] = True

            file_prst: Counter = Counter()
            file_prst_tokens: set[str] = set()
            for name in slide_names:
                text = read_text(zf, name)
                if text is None:
                    continue
                prsts = PRST_RE.findall(text)
                if prsts:
                    file_prst.update(prsts)
                    file_prst_tokens.update(prsts)
                if CUST_GEOM_RE.search(text):
                    facts["cust_geom"] = True
                alt = ALTERNATE_RE.search(text)
                if alt:
                    facts["alternate"] = True
                    # AlternateContent 是否出现在 spTree 内：取最后一次 spTree 起点之后
                    sptree = list(SPTREE_RE.finditer(text))
                    if sptree and alt.start() > sptree[-1].start():
                        facts["alternate_in_sptree"] = True
                if OLE_OBJ_RE.search(text):
                    facts["ole_obj"] = True
                for uri in GRAPHIC_DATA_URI_RE.findall(text):
                    kind = classify_uri(uri)
                    facts["uri_kinds"][kind] += 1
                    facts["uri_files"][kind] += 1

            facts["prst"].update(file_prst)
            # 每个文件对每个 prst 令牌至多计 1 次文件数（跨该文件所有 slide 去重）
            for p in file_prst_tokens:
                facts["prst_files"][p] += 1

            for name in names:
                if CHART_PART_RE.match(name):
                    text = read_text(zf, name)
                    if text is None:
                        continue
                    for fam in CHART_FAMILY_RE.findall(text):
                        facts["chart_families"][fam.lower()] += 1
    except Exception:
        # 打不开 / 非 zip / 损坏：不可读
        return {**facts, "readable": False, "entry_limit_rejected": False}

    return facts


def main() -> int:
    ap = argparse.ArgumentParser(description="PPTX 真实样本台账扫描器（只读、聚合）")
    ap.add_argument(
        "directory",
        nargs="?",
        default=str(Path.home() / "Downloads"),
        help="扫描目录（默认 ~/Downloads）",
    )
    ap.add_argument("--top", type=int, default=40, help="prst 频次表展示前 N（默认 40）")
    ap.add_argument("--json", action="store_true", help="以 JSON 输出（供程序消费）")
    args = ap.parse_args()

    root = Path(args.directory).expanduser()
    if not root.is_dir():
        print(f"目录不存在: {root}", file=sys.stderr)
        return 2

    files = sorted(
        p for p in root.rglob("*.pptx") if p.is_file() and not p.is_symlink()
    )

    readable = 0
    corrupt = 0
    entry_rejected = 0
    prst_total: Counter = Counter()
    prst_files: Counter = Counter()
    cust_geom_files = 0
    alternate_files = 0
    alternate_in_sptree_files = 0
    uri_kind_total: Counter = Counter()
    uri_kind_files: Counter = Counter()
    ole_obj_files = 0
    chart_family_files: Counter = Counter()

    for p in files:
        f = scan_file(p)
        if f["entry_limit_rejected"]:
            entry_rejected += 1
            continue
        if not f["readable"]:
            corrupt += 1
            continue
        readable += 1
        prst_total.update(f["prst"])
        prst_files.update(f["prst_files"])
        if f["cust_geom"]:
            cust_geom_files += 1
        if f["alternate"]:
            alternate_files += 1
        if f["alternate_in_sptree"]:
            alternate_in_sptree_files += 1
        uri_kind_total.update(f["uri_kinds"])
        for k, v in f["uri_files"].items():
            # 每个文件对每个 uri 种类至多计 1 次文件数
            uri_kind_files[k] += 1
        if f["ole_obj"]:
            ole_obj_files += 1
        for fam in f["chart_families"]:
            chart_family_files[fam] += 1

    result = {
        "scanned": len(files),
        "readable": readable,
        "corrupt": corrupt,
        "entry_limit_rejected": entry_rejected,
        "prst_top": [
            {"token": t, "count": c, "files": prst_files.get(t, 0)}
            for t, c in prst_total.most_common(args.top)
        ],
        "prst_distinct": len(prst_total),
        "cust_geom_files": cust_geom_files,
        "alternate_files": alternate_files,
        "alternate_in_sptree_files": alternate_in_sptree_files,
        "uri_kinds": dict(uri_kind_total),
        "uri_kind_files": dict(uri_kind_files),
        "ole_obj_files": ole_obj_files,
        "chart_families": dict(chart_family_files),
    }

    if args.json:
        json.dump(result, sys.stdout, ensure_ascii=False, indent=2)
        sys.stdout.write("\n")
        return 0

    print("# PPTX 真实样本台账（聚合，不含文件名）")
    print()
    print(f"- 扫描目录: {root}")
    print(f"- 样本文件总数: {len(files)}")
    print(f"- 可读 pptx: {readable}")
    print(f"- 损坏 / 不可读: {corrupt}")
    print(f"- zip 条目 >{ZIP_ENTRY_LIMIT} 被拒: {entry_rejected}")
    print(f"- 出现过的 prstGeom 令牌种数: {len(prst_total)}")
    print()
    print("## a:prstGeom/@prst 频次（前 {}）".format(args.top))
    print()
    print("| 令牌 | 出现次数 | 文件数 |")
    print("|---|---|---|")
    for row in result["prst_top"]:
        print(f"| {row['token']} | {row['count']} | {row['files']} |")
    print()
    print("## 其他元素")
    print()
    print(f"- 含 a:custGeom 的文件数: {cust_geom_files}")
    print(f"- 含 mc:AlternateContent 的文件数: {alternate_files}")
    print(f"  - 其中出现在 p:spTree 内的文件数: {alternate_in_sptree_files}")
    print(f"- 含 p:oleObj 的文件数: {ole_obj_files}")
    print()
    print("## graphicData uri 种类（出现次数 / 文件数）")
    print()
    print("| 种类 | 出现次数 | 文件数 |")
    print("|---|---|---|")
    for kind in sorted(uri_kind_total):
        print(f"| {kind} | {uri_kind_total[kind]} | {uri_kind_files.get(kind, 0)} |")
    print()
    print("## 图表族（c:*Chart，文件数）")
    print()
    if chart_family_files:
        print("| 图表族 | 文件数 |")
        print("|---|---|")
        for fam, c in sorted(chart_family_files.items(), key=lambda kv: -kv[1]):
            print(f"| {fam} | {c} |")
    else:
        print("（未观察到图表部件）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
