"""从会话里的 Read 结果拼回缺失的源码模块。

Read 的输出是 `行号→内容` 的形式，同一文件可能被读过多次（不同 offset/limit），
按行号合并、同一行以**最后一次**读到的为准，就能拼出整份文件。

用法：python _recover/recover_from_reads.py <会话.jsonl> <项目目录> [--dry]
"""
import json
import os
import re
import sys

PROJ = r'D:\workbuddy outside\2026-10-16-18-34-55\AI-interview-Assistant-Windows'
LINE = re.compile(r'^\s*(\d+)\u2192(.*)$')


def collect(jsonl):
    calls = {}
    results = {}
    with open(jsonl, encoding='utf-8', errors='replace') as f:
        for line in f:
            if 'function_call' not in line:
                continue
            try:
                o = json.loads(line)
            except Exception:
                continue
            t = o.get('type')
            if t == 'function_call' and o.get('name') == 'Read':
                a = o.get('arguments')
                if isinstance(a, str):
                    try:
                        a = json.loads(a)
                    except Exception:
                        continue
                if isinstance(a, dict) and a.get('file_path'):
                    calls[o.get('callId') or o.get('id')] = {
                        'path': os.path.normpath(a['file_path']),
                        'ts': o.get('timestamp', 0)
                    }
            elif t == 'function_call_result' and o.get('name') == 'Read':
                cid = o.get('callId')
                if cid in calls:
                    out = (o.get('output') or {}).get('text') or ''
                    results[cid] = (calls[cid]['ts'], out)
    return calls, results


def build(calls, results):
    """path -> {lineNo: text}，同一行取最晚一次读取"""
    per = {}
    for cid, (ts, text) in results.items():
        path = calls[cid]['path']
        m = per.setdefault(path, {})
        for raw in text.splitlines():
            hit = LINE.match(raw)
            if not hit:
                continue
            no = int(hit.group(1))
            body = hit.group(2)
            if no not in m or ts >= m[no][0]:
                m[no] = (ts, body)
    return per


def main():
    jsonl, out_dir = sys.argv[1], sys.argv[2]
    dry = '--dry' in sys.argv
    calls, results = collect(jsonl)
    per = build(calls, results)
    print(f'Read 调用 {len(calls)} 次，覆盖 {len(per)} 个文件\n')

    written = 0
    for path, lines in sorted(per.items()):
        if not path.lower().startswith(PROJ.lower()):
            continue
        rel = os.path.relpath(path, PROJ)
        dest = os.path.join(out_dir, rel)
        if os.path.exists(dest):
            continue
        if 1 not in lines:
            print(f'  ✗ {rel}  没有第 1 行，跳过')
            continue
        top = max(lines)
        missing = [n for n in range(1, top + 1) if n not in lines]
        if missing:
            print(f'  ~ {rel}  1-{top} 行，缺 {len(missing)} 行（{missing[:6]}），跳过')
            continue
        content = '\n'.join(lines[n][1] for n in range(1, top + 1)) + '\n'
        written += 1
        print(f'  ✓ {rel}  {top} 行')
        if dry:
            continue
        os.makedirs(os.path.dirname(dest) or out_dir, exist_ok=True)
        with open(dest, 'w', encoding='utf-8', newline='\n') as f:
            f.write(content)
    print(f'\n可拼回 {written} 个文件')


if __name__ == '__main__':
    main()
