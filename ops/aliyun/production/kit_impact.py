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
        return kit.identity(kit.source_contents())


if __name__ == '__main__':
    receiver = impact(sys.argv[1])
    if receiver:
        print(f'::warning::Receiver changed. Prepare and verify KIT_ID={receiver} before merging.')
