"""给「只被 Edit 过、没有 Write 基线」的文件找回来历。

思路：`~/.workbuddy-ai/file-history/<会话>/<hash>@vN` 存的是**每次改动前的完整内容**。
拿某个文件的第一条 Edit 的 old_string 当指纹，在所有快照里找包含它的版本，
再把该文件的整条编辑链套上去——能全部命中的那个版本就是正确基线。

用法：python _recover/recover_bases.py <会话.jsonl> <目标目录> [--dry]
"""
import json
import os
import sys
import glob

PROJ = r'D:\workbuddy outside\2026-10-16-18-34-55\AI-interview-Assistant-Windows'
HIST = r'C:\Users\15539\.workbuddy-ai\file-history'


def load_edits(jsonl):
    per = {}
    with open(jsonl, encoding='utf-8', errors='replace') as f:
        for line in f:
            if '"function_call"' not in line:
                continue
            try:
                o = json.loads(line)
            except Exception:
                continue
            if o.get('type') != 'function_call':
                continue
            name = o.get('name')
            if name not in ('Write', 'Edit'):
                continue
            a = o.get('arguments')
            if isinstance(a, str):
                try:
                    a = json.loads(a)
                except Exception:
                    continue
            if not isinstance(a, dict) or not a.get('file_path'):
                continue
            p = os.path.normpath(a['file_path'])
            if not p.lower().startswith(PROJ.lower()):
                continue
            rel = os.path.relpath(p, PROJ)
            per.setdefault(rel, []).append((o.get('timestamp', 0), name, a))
    for rel in per:
        per[rel].sort(key=lambda x: x[0])
    return per


def load_snapshots():
    """[(group, version, content)] —— 只读文本快照，跳过二进制。"""
    out = []
    for path in glob.glob(os.path.join(HIST, '*', '*@v*')):
        base = os.path.basename(path)
        group, _, ver = base.partition('@v')
        try:
            ver = int(ver)
        except ValueError:
            continue
        try:
            with open(path, 'rb') as f:
                raw = f.read()
            text = raw.decode('utf-8')
        except (UnicodeDecodeError, OSError):
            continue
        out.append((group, ver, text))
    return out


def apply_chain(content, edits):
    """返回 (命中数, 结果)；遇到不匹配就停。"""
    cur = content
    n = 0
    for _ts, name, a in edits:
        old = a.get('old_string')
        new = a.get('new_string')
        if old is None or new is None or old not in cur:
            break
        cur = cur.replace(old, new, 1) if not a.get('replace_all') else cur.replace(old, new)
        n += 1
    return n, cur


def main():
    jsonl, out_dir = sys.argv[1], sys.argv[2]
    dry = '--dry' in sys.argv
    per = load_edits(jsonl)
    snaps = load_snapshots()
    print(f'快照 {len(snaps)} 份，涉及 {len({g for g,_,_ in snaps})} 个文件槽')

    # 只处理没有 Write 基线的
    targets = {rel: ev for rel, ev in per.items() if all(n == 'Edit' for _, n, _ in ev)}
    print(f'需要找基线的文件 {len(targets)} 个\n')

    recovered = {}
    for rel, edits in sorted(targets.items()):
        if not edits:
            continue
        first_old = edits[0][2].get('old_string') or ''
        if len(first_old) < 8:
            print(f'  跳过（指纹太短）{rel}')
            continue
        cands = [(g, v, c) for g, v, c in snaps if first_old in c]
        best = None
        for g, v, c in cands:
            score, result = apply_chain(c, edits)
            if best is None or score > best[0]:
                best = (score, g, v, result)
        total = len(edits)
        if best and best[0] == total:
            recovered[rel] = best[3]
            print(f'  ✓ {rel}  {total}/{total} 编辑全部命中（快照 {best[1]}@v{best[2]}）')
        elif best and best[0] >= max(1, int(total * 0.8)):
            recovered[rel] = best[3]
            print(f'  ~ {rel}  {best[0]}/{total} 命中（快照 {best[1]}@v{best[2]}），内容可能偏旧')
        else:
            got = best[0] if best else 0
            print(f'  ✗ {rel}  只命中 {got}/{total}，放弃')

    print(f'\n找回 {len(recovered)} / {len(targets)}')
    if dry:
        return
    for rel, content in recovered.items():
        path = os.path.join(out_dir, rel)
        os.makedirs(os.path.dirname(path) or out_dir, exist_ok=True)
        with open(path, 'w', encoding='utf-8', newline='') as f:
            f.write(content)
    print('已写入', out_dir)


if __name__ == '__main__':
    main()
