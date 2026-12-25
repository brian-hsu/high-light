#!/usr/bin/env python3
"""更新工單狀態：start <n>，或 done <n> <驗證紀錄檔>（勾選全部驗收條件並附上紀錄）。"""
import pathlib, re, sys

root = pathlib.Path(__file__).resolve().parent.parent / 'docs' / 'tickets'
action, num = sys.argv[1], int(sys.argv[2])
ticket = next(root.glob(f'T{num:02d}-*.md'))
overview = root / 'README.md'
status = '進行中' if action == 'start' else '完成'
text = overview.read_text(encoding='utf-8')
text = re.sub(rf'^(\| \[T{num:02d} .*\| )(待辦|進行中|完成)( \|)$', rf'\g<1>{status}\3', text, flags=re.M)
overview.write_text(text, encoding='utf-8')
if action == 'done':
    body = ticket.read_text(encoding='utf-8').replace('- [ ] ', '- [x] ')
    record = pathlib.Path(sys.argv[3]).read_text(encoding='utf-8')
    ticket.write_text(body.rstrip() + '\n\n## 驗證紀錄\n\n' + record, encoding='utf-8')
