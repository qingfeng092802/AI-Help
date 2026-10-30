"""从 WorkBuddy 会话记录里重放 Write / Edit 操作，把被删掉的项目文件重建出来。

用法：
    python _recover/replay.py <会话.jsonl> <目标目录> [--dry]

原理：会话里每一次 Write 都带完整 content、每一次 Edit 都带 old_string / new_string。
按时间顺序重放，就是文件在会话结束时的真实内容。
"""
import json
import os
import sys
import collections

PROJ = r'D:\workbuddy outside\2026-10-16-18-34-55\AI-interview-Assistant-Windows'


def load_ops(jsonl):
    ops = []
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
            args = o.get('arguments')
            if isinstance(args, str):
                try:
                    args = json.loads(args)
                except Exception:
                    continue
            if not isinstance(args, dict):
                continue
            ops.append((o.get('timestamp', 0), name, args))
    ops.sort(key=lambda x: x[0])
    return ops


def rel_path(p):
    p = os.path.normpath(p)
    if p.lower().startswith(PROJ.lower()):
        return os.path.relpath(p, PROJ)
    return None


def replay(ops):
    files = {}
    missing = set()
    failed = []
    for _ts, name, args in ops:
        raw = args.get('file_path')
        if not raw:
            continue
        rel = rel_path(raw)
        if rel is None:
            continue
        if name == 'Write':
            files[rel] = args.get('content') or ''
            missing.discard(rel)
            continue
        old = args.get('old_string')
        new = args.get('new_string')
        cur = files.get(rel)
        if cur is None:
            missing.add(rel)
            failed.append((rel, 'edit-before-write'))
            continue
        if old is None or new is None:
            continue
        if old not in cur:
            failed.append((rel, 'old-not-found'))
            continue
        if args.get('replace_all'):
            files[rel] = cur.replace(old, new)
        else:
            n = cur.count(old)
            if n != 1:
                failed.append((rel, f'ambiguous-count={n}'))
            files[rel] = cur.replace(old, new, 1)
    return files, missing, failed


def main():
    jsonl, out = sys.argv[1], sys.argv[2]
    dry = '--dry' in sys.argv
    ops = load_ops(jsonl)
    files, missing, failed = replay(ops)
    print(f'操作 {len(ops)} 条，重建文件 {len(files)} 个')
    print(f'只被 Edit 过、没有 Write 基线：{len(missing)} 个')
    for m in sorted(missing):
        print('   缺基线 ', m)
    cnt = collections.Counter(r for _, r in failed)
    if cnt:
        print('编辑未命中：', dict(cnt))
        for rel, why in failed[:15]:
            print('   ', why, rel)
    if dry:
        return
    for rel, content in files.items():
        path = os.path.join(out, rel)
        os.makedirs(os.path.dirname(path) or out, exist_ok=True)
        with open(path, 'w', encoding='utf-8', newline='') as f:
            f.write(content)
    print('已写入', out)


if __name__ == '__main__':
    main()
