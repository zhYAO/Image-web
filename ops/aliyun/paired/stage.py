"""Prepare a verified backend archive while the caller holds deploy.lock."""
import os
from pathlib import Path
import tempfile


def pointers(root):
    result={}
    for name in ('current','previous','last-deployment-run'):
        path=root/name
        if not os.path.lexists(path):result[name]=None
        elif path.is_symlink():result[name]=('link',os.readlink(path))
        elif path.is_file():result[name]=('file',path.read_bytes())
        else:raise ValueError('Uncertain deployment pointer/sequence')
    return result


def prepare(bridge, adapter, sha, outer_sha, manifest_sha):
    if not (bridge.HEX40.fullmatch(sha) and bridge.HEX64.fullmatch(outer_sha)
            and bridge.HEX64.fullmatch(manifest_sha)):
        raise ValueError('Exact approved artifact digests required')
    before = pointers(adapter.root)
    adapter.current_target()
    adapter.target_check()
    adapter.service_check()
    with tempfile.TemporaryDirectory(prefix='.pair-incoming-', dir=adapter.root) as incoming:
        archive = Path(incoming) / 'transport.tgz'
        bridge.copy_incoming(adapter.root, sha, archive, outer_sha)
        _, reused = adapter.prepare_archive(archive, sha, outer_sha, manifest_sha, run_probe=True)
    if pointers(adapter.root) != before:
        raise ValueError('Pointers/sequence changed during preparation; reconcile')
    return {'backendRelease': sha, 'manifestSha256': manifest_sha, 'activated': False,
            'reused': reused, 'productionReady': False}
