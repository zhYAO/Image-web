#!/usr/bin/python3
"""Install one API key on the server without putting it in shell history."""
import getpass
import os
from pathlib import Path
import re
import stat
import sys
import tempfile

folder = Path('/etc/zimage-native')
destination = folder / 'provider.env'
if not sys.stdin.isatty() or not sys.stderr.isatty() or os.geteuid() != 0:
    raise SystemExit('Run as root in an interactive terminal.')
if folder.is_symlink() or folder.stat().st_uid or stat.S_IMODE(folder.stat().st_mode) != 0o700:
    raise SystemExit('Expected a private root-owned configuration directory.')
if destination.is_symlink():
    raise SystemExit('Unexpected destination.')
if destination.exists():
    if not destination.is_file() or destination.stat().st_uid or not re.fullmatch(
        rb'OPENAI_API_KEY=[A-Za-z0-9._-]{24,1024}\n?', destination.read_bytes()
    ):
        raise SystemExit('Configuration already exists. No changes made.')
    if input('已有配置。输入 REPLACE 确认替换，其他输入取消 > ') != 'REPLACE':
        raise SystemExit('已取消。')
key = getpass.getpass('粘贴 OpenAI API Key，然后按回车。输入不会显示 > ').strip()
if not re.fullmatch(r'sk-[a-zA-Z0-9._-]{21,1021}', key):
    raise SystemExit('格式不符，未保存。请使用 OpenAI 项目的 API Key。')
os.umask(0o077)
fd, tmp = tempfile.mkstemp(dir=folder)
try:
    with os.fdopen(fd, 'w', encoding='ascii') as output:
        output.write('OPENAI_API_KEY=' + key + '\n')
        output.flush()
        os.fsync(output.fileno())
    os.replace(tmp, destination)
finally:
    Path(tmp).unlink(missing_ok=True)
print('已安全保存。可以关闭终端，并在聊天中回复「已配置」。此操作未调用模型，也未切换网站。')
