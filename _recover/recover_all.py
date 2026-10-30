"""统一恢复脚本：按「快照优先、Write 兜底」重建整份源码。

为什么不是简单的「重放 Write + Edit」：只要有一条 Edit 的 old_string 没命中
（文件被别的方式改过、或同一段文本出现多次），重放就会产出一个**拼接体**——
前一半是旧版、后一半是新版，能读但编译不过。快照法不会：它取的是磁盘上真实存在过
的某个完整状态，再套上它之后的编辑，前后天然一致。

优先级：
  1. 有 Edit 的文件 → 用最后一条 Edit 的 old_string 当指纹，找最新的快照，
     套上「这条及之后」的编辑；命中不了就往前退一条 Edit 再试。
  2. 只有 Write、没有 Edit 的文件 → 直接用最后一次 Write 的内容（就是终态）。
  3. 两者都没有（从没被改过）→ 交给 recover_from_reads.py。

用法：python _recover/recover_all.py <会话.jsonl> <项目目录> [--dry]
"""
import json
import os
import sys
import glob

PROJ = r'D:\workbuddy outside\2026-10-16-18-34-55\AI-interview-Assistant-Windows'
HIST = r'C:\Users\15539\.workbuddy-ai\file-history'


def norm(p):
    return os.path.normpath(p)


def load_ops(jsonl):
    per = {}
    with open(jsonl, encoding='utf-8', errors='replace') as f:
        for line in f:
            if '"function_call"' not in line:
                continue
            try:
                o = json.loads(line)
            except Exception:
                continue
            if o.get('type') != 'function_call' or o.get('name') not in ('Write', 'Edit'):
                continue
            a = o.get('arguments')
            if isinstance(a, str):
                try:
                    a = json.loads(a)
                except Exception:
                    continue
            if not isinstance(a, dict) or not a.get('file_path'):
                continue
            p = norm(a['file_path'])
            if not p.lower().startswith(PROJ.lower()):
                continue
            rel = os.path.relpath(p, PROJ)
            per.setdefault(rel, []).append((o.get('timestamp', 0), o['name'], a))
    for rel in per:
        per[rel].sort(key=lambda x: x[0])
    return per


def load_snaps():
    out = []
    for path in glob.glob(os.path.join(HIST, '*', '*@v*')):
        group, _, ver = os.path.basename(path).partition('@v')
        try:
            ver = int(ver)
            with open(path, 'rb') as f:
                text = f.read().decode('utf-8')
        except (ValueError, UnicodeDecodeError, OSError):
            continue
        try:
            mtime = os.path.getmtime(path)
        except OSError:
            mtime = 0
        out.append((mtime, group, ver, text.replace('\r\n', '\n'), '\r\n' in text))
    return out


def apply_chain(content, edits):
    cur = content
    n = 0
    for _ts, _name, a in edits:
        old = a.get('old_string')
        new = a.get('new_string')
        if old is None or new is None:
            break
        old = old.replace('\r\n', '\n')
        new = new.replace('\r\n', '\n')
        if old not in cur:
            break
        cur = cur.replace(old, new) if a.get('replace_all') else cur.replace(old, new, 1)
        n += 1
    return n, cur


def main():
    jsonl, out_dir = sys.argv[1], sys.argv[2]
    dry = '--dry' in sys.argv
    per = load_ops(jsonl)
    snaps = load_snaps()
    print(f'快照 {len(snaps)} 份；待处理文件 {len(per)} 个\n')

    done = {}
    via = {}
    for rel, ops in sorted(per.items()):
        edits = [o for o in ops if o[1] == 'Edit']
        writes = [o for o in ops if o[1] == 'Write']

        if edits:
            best = None
            for k in range(len(edits) - 1, -1, -1):
                fp = (edits[k][2].get('old_string') or '').replace('\r\n', '\n')
                if len(fp) < 8:
                    continue
                cands = sorted([s for s in snaps if fp in s[3]], reverse=True)
                for mtime, group, ver, text, crlf in cands:
                    score, result = apply_chain(text, edits[k:])
                    if score == len(edits) - k:
                        best = (result, crlf, k, len(edits))
                        break
                if best:
                    break
            if best:
                done[rel] = best[0]
                via[rel] = ('snapshot', best[2], best[3])
                continue

        if writes:
            done[rel] = writes[-1][2].get('content') or ''
            via[rel] = ('write', 0, 0)
            continue

        print(f'  ? {rel}  既没有 Edit 也没有 Write，留给 reads')

    from collections import Counter
    c = Counter(v[0] for v in via.values())
    print(f'\n重建 {len(done)} 个：快照法 {c["snapshot"]} 个，Write 兜底 {c["write"]} 个')
    partial = [(r, v[1] + 1, v[2]) for r, v in via.items() if v[0] == 'snapshot' and v[1] > 0]
    if partial:
        print(f'以「第 k 条编辑前的快照」为基线（k>1 说明更早的编辑没能重放，但结果仍是终态）：{len(partial)} 个')
        for r, k, total in sorted(partial)[:8]:
            print(f'   {r}  k={k}/{total}')

    if dry:
        return
    for rel, content in done.items():
        dest = os.path.join(out_dir, rel)
        os.makedirs(os.path.dirname(dest) or out_dir, exist_ok=True)
        with open(dest, 'w', encoding='utf-8', newline='\n') as f:
            f.write(content)
    print('已写入', out_dir)


if __name__ == '__main__':
    main()
