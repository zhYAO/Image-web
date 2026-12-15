"""Exercise effective release settings without touching local SSH or systemd."""
from pathlib import Path
import stat
import subprocess
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import verify_receiver as verify


ID = 'a' * 64
SOURCE = '192.0.2.6'
KIT = f'/usr/local/libexec/zimage-production/versions/{ID}/kit.py'
COMMAND = f'/usr/bin/python3 -I -B {KIT}'
SSH = f'''forcecommand /usr/bin/sudo -n -- {COMMAND}
permittty no
permituserrc no
disableforwarding yes
authenticationmethods publickey
'''
SUDO = f'''Matching Defaults entries for zimage-release on host:
    env_reset, use_pty, !use_pty

User zimage-release may run the following commands on host:
    (root) NOSETENV: NOPASSWD: {COMMAND}
'''


class ReceiverVerificationTests(unittest.TestCase):
    def check(self, ssh=SSH, sudo=SUDO, installed=True):
        calls = []

        def output(*args):
            calls.append(args)
            if args[0] == '/usr/sbin/sshd':
                self.assertEqual(args[1:], ('-T', '-C', f'user=zimage-release,addr={SOURCE},host={SOURCE}'))
                return ssh
            if args[0] == '/usr/bin/sudo':
                self.assertEqual(args[1:], ('-n', '-l', '-U', 'zimage-release'))
                return sudo
            self.assertEqual(args, ('/usr/bin/python3', '-I', '-B', KIT, 'check'))
            if not installed:
                raise subprocess.CalledProcessError(1, args)
            return ''

        with patch.object(verify, 'output', side_effect=output), patch.object(verify, 'trusted_entrypoint') as trust:
            verify.check(ID, SOURCE)
            trust.assert_called_once_with(Path(KIT))
        self.assertEqual(len(calls), 3)

    def test_checks_the_exact_ssh_sudo_and_running_receiver(self):
        self.check()
        self.check(sudo=SUDO.replace('NOSETENV: NOPASSWD:', 'NOPASSWD: NOSETENV:'))

    def test_rejects_stale_forced_command_before_installed_kit_check(self):
        with self.assertRaisesRegex(ValueError, 'forcecommand'):
            self.check(ssh=SSH.replace(ID, 'b' * 64))

    def test_rejects_inexact_commands_or_interactive_access(self):
        for settings in (SSH.replace(KIT, KIT+' check'), SSH.replace('permittty no', 'permittty yes'),
                         SSH.replace('disableforwarding yes', ''), SSH.replace('publickey', 'any'),
                         SSH.replace('permituserrc no', 'permituserrc yes')):
            with self.subTest(settings=settings), self.assertRaises(ValueError):
                self.check(ssh=settings)

    def test_rejects_different_or_broader_sudo_access_and_effective_pty(self):
        for settings in (SUDO.replace(ID, 'b' * 64), SUDO.replace('NOSETENV:', 'SETENV:'),
                         SUDO.replace('!use_pty', 'use_pty'), SUDO.replace('!use_pty', '!use_pty, use_pty'),
                         SUDO + '    (root) NOPASSWD: ALL\n', SUDO.replace(KIT, KIT+' *')):
            with self.subTest(settings=settings), self.assertRaises(ValueError):
                self.check(sudo=settings)

    def test_live_installation_failure_stays_a_failure(self):
        with self.assertRaises(subprocess.CalledProcessError):
            self.check(installed=False)

    def test_malformed_inputs_do_not_launch_commands(self):
        with patch.object(verify, 'output') as call:
            for identity, address in [('current', SOURCE), ('A'*64, SOURCE), (ID, SOURCE+',user=other'),
                                      (ID, 'fe80::1%eth0'), (ID, '127.0.0.999')]:
                with self.assertRaises(ValueError):
                    verify.check(identity, address)
            call.assert_not_called()

    def test_rejects_untrusted_entrypoint_or_parent(self):
        good = SimpleNamespace(st_uid=0, st_mode=stat.S_IFREG | 0o644, st_nlink=1)
        for uid, mode, links in [(1, stat.S_IFREG | 0o644, 1), (0, stat.S_IFLNK | 0o777, 1),
                                 (0, stat.S_IFREG | 0o666, 1), (0, stat.S_IFREG | 0o644, 2)]:
            info = SimpleNamespace(st_uid=uid, st_mode=mode, st_nlink=links)
            with patch.object(Path, 'lstat', return_value=info), self.assertRaises(ValueError):
                verify.trusted_entrypoint(Path(KIT))
        writable_dir = SimpleNamespace(st_uid=0, st_mode=stat.S_IFDIR | 0o775)
        with patch.object(Path, 'lstat', side_effect=[good, writable_dir]), self.assertRaises(ValueError):
            verify.trusted_entrypoint(Path(KIT))
