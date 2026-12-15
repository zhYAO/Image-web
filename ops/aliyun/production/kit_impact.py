import os
import re
import subprocess
import sys
from pathlib import Path

import kit


def impact(base):
    if not re.fullmatch('[0-9a-f]{40}', base):
        raise ValueError('Expected a full PR base SHA')
    root = Path(__file__).resolve().parents[3]
    paths = ['ops/aliyun/' + source for source in kit.FILES.values()]
    changed = subprocess.check_output(
        ['git', 'diff', '--no-renames', '--name-only', '-z', base, 'HEAD', '--', *paths], cwd=root)
    if changed:
        return kit.identity(kit.source_contents()), changed.decode().rstrip("\0").split("\0")


def report(base):
    result = impact(base)
    if not result:
        return
    receiver, paths = result
    print(f'::warning::Receiver changed. Prepare and verify KIT_ID={receiver} before merging.')
    summary = os.environ.get('GITHUB_STEP_SUMMARY')
    if not summary:
        return
    try:
        with open(summary, 'a', encoding='utf-8') as out:
            write_summary(out, os.environ.get('GITHUB_SHA', ''), receiver, paths)
    except OSError:
        print('::warning::Could not append the job summary. See ops/aliyun/production/README.md.')


def write_summary(out, sha, receiver, paths):
    guide = 'ops/aliyun/production/README.md'
    print('## 合并前核验生产接收器\n', file=out)
    if re.fullmatch('[a-f0-9]{40}', sha):
        guide = f'[接收器核验手册](https://github.com/zhYAO/Image-web/blob/{sha}/{guide})'
        print(f'本次 PR 检查的合并提交为 `{sha}`。\n', file=out)
    print(f'候选 `KIT_ID` 为 `{receiver}`。此告警不阻止合并，检查未连接生产。\n', file=out)
    for path in paths:
        print(f'- `{path}`', file=out)
    print('\n在同一提交运行 `python3 -I -B ops/aliyun/production/kit.py digest` 核对摘要。', file=out)
    print(f'请获授权的维护者按{guide}运行 `verify_receiver.py`，核对 SSH 强制命令、sudo 授权和'
          '运行中加载的 preload，在合并前记录核验结果和回滚条件。', file=out)


if __name__ == '__main__':
    report(sys.argv[1])
