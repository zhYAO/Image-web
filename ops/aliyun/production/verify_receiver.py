"""Read-only host check. Verify the release account before running the installed kit's check."""
import ipaddress
import os
from pathlib import Path
import re
import stat
import subprocess
import sys


def output(*args):
    return subprocess.check_output(args, text=True, timeout=60, stdin=subprocess.DEVNULL,
                                   env={'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LC_ALL': 'C'})


def trusted_entrypoint(path):
    # Do not execute a symlink or a user-writable entrypoint, even for a check.
    for item in (path, *path.parents):
        info = item.lstat()
        kind = stat.S_ISREG if item == path else stat.S_ISDIR
        if not kind(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
            raise ValueError('Expected a root-managed receiver path')
        if item == path and info.st_nlink != 1:
            raise ValueError('Unexpected receiver link count')


def check_access(kit, address):
    command = f'/usr/bin/python3 -I -B {kit}'

    effective = output('/usr/sbin/sshd', '-T', '-C', f'user=zimage-release,addr={address},host={address}')
    lines = effective.splitlines()
    for key, value in {
        'forcecommand': '/usr/bin/sudo -n -- ' + command,
        'permittty': 'no', 'permituserrc': 'no', 'disableforwarding': 'yes', 'authenticationmethods': 'publickey',
    }.items():
        if [line for line in lines if line.startswith(key+' ')] != [key+' '+value]:
            raise ValueError('Unexpected effective SSH setting: ' + key)

    policy = output('/usr/bin/sudo', '-n', '-l', '-U', 'zimage-release')
    defaults, separator, commands = policy.partition('User zimage-release may run the following commands on ')
    # A later Defaults entry can override the global use_pty setting.
    pty = re.findall(r'(?:^|[\s,])(!?use_pty)(?=[\s,]|$)', defaults)
    if not separator or not pty or pty[-1] != '!use_pty':
        raise ValueError('Cannot confirm sudo binary input without a pseudo-terminal')
    rule = commands.partition('\n')[2].strip()
    if rule not in (f'(root) NOSETENV: NOPASSWD: {command}', f'(root) NOPASSWD: NOSETENV: {command}'):
        raise ValueError('Expected exactly one restricted sudo rule for the candidate receiver')


def check(identity, source):
    if not re.fullmatch('[a-f0-9]{64}', identity):
        raise ValueError('Expected an independently reviewed KIT_ID')
    try:
        address = ipaddress.ip_address(source)
        if '%' in source:
            raise ValueError
    except ValueError:
        raise ValueError('Expected the release SSH source address') from None
    kit = Path('/usr/local/libexec/zimage-production/versions') / identity / 'kit.py'
    check_access(kit, address)
    trusted_entrypoint(kit)
    output('/usr/bin/python3', '-I', '-B', str(kit), 'check')


if __name__ == '__main__':
    if len(sys.argv) != 3 or os.geteuid() != 0 or not sys.flags.isolated or not sys.dont_write_bytecode:
        sys.exit('Run as root: /usr/bin/python3 -I -B verify_receiver.py KIT_ID SOURCE_IP')
    try:
        check(sys.argv[1], sys.argv[2])
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
        sys.exit(f'Receiver verification failed while running {error.cmd[0]}')
    except (OSError, ValueError) as error:
        sys.exit(f'Receiver verification failed: {error}')
    print('SSH, sudo, installed kit and live preload checked: ' + sys.argv[1])
