#!/usr/bin/env python3
"""Prepare one isolated, socket-only PostgreSQL cluster and system accounts.

Run on the verified server as root. No existing web unit, firewall, proxy, DNS
record or shared database is modified. QA and stage have separate credentials.
"""
import argparse
import grp
import os
import pathlib
import pwd
import secrets
import shutil
import socket
import subprocess
import time

parser = argparse.ArgumentParser()
parser.add_argument('target', choices=('qa', 'stage'))
args = parser.parse_args()
qa = args.target == 'qa'
name = 'zimage-native-qa' if qa else 'zimage-native'
database = 'zimage_native_qa' if qa else 'zimage_native'
port = 17982 if qa else 17981
state = pathlib.Path('/var/lib', name)
config = pathlib.Path('/etc', name)
app = pathlib.Path('/opt', name)
data = state / 'postgres'
sockets = state / 'socket'
owner = 'zi_owner'
container = name + '-db'
image = 'postgres:18'
if os.geteuid() != 0 or not pathlib.Path('/opt/zimage').is_dir():
    raise SystemExit('Unexpected server or account')
os.umask(0o077)


def run(*cmd):
    return subprocess.check_output(cmd, text=True, stderr=subprocess.PIPE).strip()


def directory(path, uid=0, gid=0, mode=0o700):
    if path.is_symlink():
        raise SystemExit('Refusing symlink')
    if not path.exists():
        path.mkdir()
        os.chown(path, uid, gid)
        path.chmod(mode)
    if not path.is_dir() or (path.stat().st_uid, path.stat().st_gid, path.stat().st_mode & 0o777) != (uid, gid, mode):
        raise SystemExit('Unexpected path ownership or permissions for ' + str(path))


def private_file(path, value):
    if path.is_symlink() or path.exists():
        raise SystemExit('Refusing to overwrite ' + path.name)
    with path.open('x') as handle:
        handle.write(value + '\n')
        handle.flush()
        os.fsync(handle.fileno())


if shutil.disk_usage('/var/lib').free < 5 * 1024**3:
    raise SystemExit('Insufficient disk reserve')
available = int(next(line.split()[1] for line in pathlib.Path('/proc/meminfo').read_text().splitlines() if line.startswith('MemAvailable:')))
if available < 250 * 1024:
    raise SystemExit('Insufficient memory reserve')
run('docker', 'image', 'inspect', '--format', '{{.Id}}', image)
try:
    account = pwd.getpwnam(name)
except KeyError:
    run('useradd', '--system', '-M', '--user-group', '-d', str(state), '-s', '/usr/sbin/nologin', name)
    account = pwd.getpwnam(name)
uid, gid = account.pw_uid, account.pw_gid
if uid == 0 or account.pw_dir != str(state) or account.pw_shell != '/usr/sbin/nologin' or grp.getgrgid(gid).gr_name != name:
    raise SystemExit('Conflicting native account')

directory(config)
directory(app, mode=0o755)
directory(app/'releases', mode=0o755)
directory(state, 0, gid, 0o710)
directory(state/'objects', uid, gid)
directory(data, 999, 999)
directory(sockets, 999, gid, 0o750)
if not (config/'runtime.env').exists():
    with socket.socket() as test:
        test.bind(('127.0.0.1', port))
    if any(data.iterdir()):
        raise SystemExit('Unmanaged data directory')
    app_pass = secrets.token_urlsafe(48)
    admin_pass = secrets.token_urlsafe(48)
    private_file(config/'postgres.password', admin_pass)
    os.chown(config/'postgres.password', 999, 999)
    (config/'postgres.password').chmod(0o400)
    private_file(config/'bootstrap.env', '\n'.join([
        'ZIMAGE_BACKEND=native', 'PGHOST='+str(sockets), 'PGPORT=5432',
        'PGDATABASE='+database, 'PGUSER='+owner, 'PGPASSWORD='+admin_pass,
        'ZIMAGE_INITIAL_PASSWORD='+app_pass]))
    private_file(config/'runtime.env', '\n'.join([
        'ZIMAGE_BACKEND=native', 'NODE_ENV=production', 'HOSTNAME=127.0.0.1', 'PORT='+str(port),
        'NEXT_TELEMETRY_DISABLED=1', 'ZIMAGE_PUBLIC_ORIGIN=http://127.0.0.1:'+str(port),
        'ZIMAGE_ALLOWED_ORIGINS=http://127.0.0.1:'+str(port),
        'ZIMAGE_DATABASE_URL=postgresql://zimage_app:'+app_pass+'@localhost:5432/'+database+'?host='+str(sockets),
        'ZIMAGE_STORAGE_ROOT='+str(state/'objects'), 'ZIMAGE_SIGNING_KEY='+secrets.token_urlsafe(48),
        'ZIMAGE_AUTH_KEY='+secrets.token_urlsafe(48), 'AUTH_RATE_LIMIT_PEPPER='+secrets.token_urlsafe(48),
        'ZIMAGE_OPENAI_ENABLED=false', 'ZIMAGE_CREDITS_ENABLED=true',
        'ZIMAGE_COMMERCE_OBSERVE_ENABLED=true', 'ZIMAGE_COMMERCE_SUBMIT_ENABLED=true',
        'ZIMAGE_COMMERCE_DIRECTION_PERCENT=100', 'ZIMAGE_COMMERCE_DIRECTION_SCENES=product-set,product-main,clone,detail',
        'ZIMAGE_COMMERCE_LEGACY_STORAGE=false', 'ZIMAGE_COMMERCE_PACKAGES_ENABLED=false',
        'ZIMAGE_COMMERCE_RETOUCH_SUBMIT_ENABLED=false', 'MALLOC_ARENA_MAX=2',
    ]))
for filename in ['bootstrap.env','runtime.env']:
    path = config/filename
    if path.is_symlink() or path.stat().st_uid != 0 or path.stat().st_mode & 0o777 != 0o600:
        raise SystemExit('Insecure environment file')
if container in run('docker', 'ps', '-a', '--format', '{{.Names}}').splitlines():
    label = run('docker', 'inspect', '--format', '{{index .Config.Labels "org.zimage.native"}}',container)
    if label != name or run('docker', 'inspect', '--format', '{{.HostConfig.NetworkMode}}',container) != 'none':
        raise SystemExit('Unmanaged database container')
    if run('docker','inspect','--format','{{.State.Running}}',container) != 'true':
        run('docker','start',container)
else:
    run('docker','run','--detach','--pull','never','--name',container,'--network','none',
        '--label','org.zimage.native='+name,'--memory','144m','--memory-swap','208m','--cpus','0.45',
        '--pids-limit','64','--restart','no' if qa else 'unless-stopped',
        '--log-opt','max-size=4m','--log-opt','max-file=2',
        '-e','POSTGRES_USER='+owner,'-e','POSTGRES_DB='+database,
        '-e','POSTGRES_PASSWORD_FILE=/run/zimage-owner',
        '-e','POSTGRES_INITDB_ARGS=--auth-local=scram-sha-256 --auth-host=scram-sha-256 --encoding=UTF8',
        '-v',str(data)+':/var/lib/postgresql',
        '-v',str(sockets)+':/zimage-socket',
        '-v',str(config/'postgres.password')+':/run/zimage-owner:ro',
        image,'-c','listen_addresses=','-c','unix_socket_directories=/var/run/postgresql,/zimage-socket',
        '-c','shared_buffers=16MB','-c','work_mem=1MB','-c','maintenance_work_mem=16MB',
        '-c','max_connections=20','-c','max_parallel_workers_per_gather=0','-c','jit=off',
        '-c','log_error_verbosity=terse','-c','log_min_error_statement=panic',
        '-c','log_parameter_max_length_on_error=0','-c','log_parameter_max_length=0')
for attempt in range(45):
    try:
        if run('docker','exec',container,'cat','/proc/1/comm')=='postgres' and (sockets/'.s.PGSQL.5432').is_socket():
            run('docker','exec',container,'pg_isready','-q','-h','/zimage-socket','-U',owner,'-d',database)
            print(name,'ready on a private socket, no published ports')
            break
    except subprocess.CalledProcessError:
        pass
    time.sleep(1)
else:
    raise SystemExit('Database startup did not complete')
