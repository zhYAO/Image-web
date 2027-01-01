"""One request on stdin, no filenames, networking, credentials or persistent caches."""
from contextlib import closing
import hashlib
import io
import json
import os
import resource
import subprocess
import sys
import tempfile
import warnings

from PIL import Image, ImageFile, features

MiB = 1 << 20
Image.MAX_IMAGE_PIXELS = 36_000_000
ImageFile.LOAD_TRUNCATED_IMAGES = False
warnings.simplefilter("error", Image.DecompressionBombWarning)
TRANSPOSE = [
    None, None, Image.Transpose.FLIP_LEFT_RIGHT, Image.Transpose.ROTATE_180,
    Image.Transpose.FLIP_TOP_BOTTOM, Image.Transpose.TRANSPOSE, Image.Transpose.ROTATE_270,
    Image.Transpose.TRANSVERSE, Image.Transpose.ROTATE_90,
]


def band(image, orientation, top, bottom):
    """Orient only a stripe. The full-resolution input has exactly one owner."""
    w, h = image.size
    if orientation in (3, 4):
        area = (0, h - bottom, w, h - top)
    elif orientation in (5, 6):
        area = (top, 0, bottom, h)
    elif orientation in (7, 8):
        area = (w - bottom, 0, w - top, h)
    else:
        area = (0, top, w, bottom)
    part = image.crop(area)
    op = TRANSPOSE[orientation]
    if op is not None:
        part = part.transpose(op)
    if part.mode != "RGBA":
        part = part.convert("RGBA")
    return part


def full_rows(image, orientation):
    width, height = image.size if orientation < 5 else image.size[::-1]
    step = max(1, 262144 // width)
    for top in range(0, height, step):
        yield top, band(image, orientation, top, min(height, top + step))


def sample(request, stripes):
    digest = hashlib.sha256(request["seed"].encode("utf8"))
    # Coordinates come from the same TS grid as the in-process decoder.
    # Never resize or quantize the input to calculate a fingerprint.
    grids = []
    for xs, ys in request["grids"]:
        if len(xs) > 832 or len(ys) > 832:
            raise ValueError()
        grids.append([xs, ys, 0, bytearray()])
    for top, rows in stripes:
        bottom = top + rows.height
        with rows:
            digest.update(rows.tobytes())
            pixels = rows.load()
            for grid in grids:
                xs, ys, index, buf = grid
                while index < len(ys) and ys[index] < bottom:
                    line = ys[index] - top
                    for x in xs:
                        buf.extend(pixels[x, line])
                    index += 1
                grid[2] = index
    sys.stdout.buffer.write(digest.digest()[:16])
    for _, _, _, data in grids:
        sys.stdout.buffer.write(data)


def jpeg_rows(source, w, h, orientation):
    """Stream one trusted decoder's exact RGB output, without a second full raster."""
    decoder = os.environ["ZIMAGE_NATIVE_DJPEG"]
    if not os.path.isabs(decoder):
        raise ValueError()
    command = [decoder, "-strict", "-maxmemory", "4096", "-maxscans", "1",
               "-dct", "int", "-rgb", "-pnm"]
    if sys.platform == "linux":
        # Both helpers exec in place. A killed Python parent must leave no
        # decoder behind, including if the API itself went away mid-scan.
        command = ["/usr/bin/setpriv", "--pdeathsig", "KILL", "/usr/bin/prlimit",
                   "--as=" + str(16 * MiB), "--cpu=8:9", "--", *command]
    # Popen inherits the kernel offset. This must be an unbuffered input:
    # a BufferedRandom seek can rewind Pillow's lookahead in userspace only.
    source.seek(0)
    with subprocess.Popen(command, stdin=source, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, close_fds=True,
                          env={"LC_ALL": "C", "MALLOC_ARENA_MAX": "1"}) as child:
        try:
            stream = child.stdout
            # This is the specific P6 emitted by the checked binary, not
            # general Netpbm. A whitespace byte can be the first pixel.
            header = f"P6\n{w} {h}\n255\n".encode("ascii")
            if stream.read(len(header)) != header:
                raise ValueError()
            step = max(1, 65536 // w)
            for top in range(0, h, step):
                count = min(step, h - top)
                data = stream.read(3 * w * count)
                if len(data) != 3 * w * count:
                    raise EOFError()
                with Image.frombytes("RGB", (w, count), data) as rgb:
                    yield top, band(rgb, orientation, 0, count)
            if stream.read(1) or child.wait(timeout=2) != 0:
                raise ValueError()
        finally:
            if child.poll() is None:
                child.kill()


def stream_sample(request, size):
    # Private, unlinked, seekable input allows both lazy header inspection
    # and a single child read, without two potentially blocking pipes.
    orientation = request["orientation"]
    if request["action"] != "sample" or request["format"] != "jpeg" or orientation not in (1, 2):
        raise ValueError()
    with tempfile.TemporaryFile(buffering=0) as source:
        while size:
            block = sys.stdin.buffer.read(min(size, 65536))
            if not block:
                raise EOFError()
            if source.write(block) != len(block):
                raise OSError()
            size -= len(block)
        if sys.stdin.buffer.read(1):
            raise ValueError()
        source.flush()
        source.seek(0)
        with Image.open(source, formats=["JPEG"]) as image:
            w, h = image.size
            if (image.format != "JPEG" or image.mode != "RGB" or image.info.get("progressive")
                    or image.info.get("progression") or getattr(image, "n_frames", 1) != 1
                    or (w, h) != (request["width"], request["height"])
                    or max(w, h) > 16384 or w * h > Image.MAX_IMAGE_PIXELS):
                raise ValueError()
        # Exhaustion verifies exit status, length and EOF before sample()
        # writes a single byte. Close on a grid error as well.
        with closing(jpeg_rows(source, w, h, orientation)) as stripes:
            sample(request, stripes)


def check_jpeg():
    # A decoder or DCT mismatch would silently split same-product history.
    w, h = 19, 13
    pixels = bytes((37 * i ^ i // 5) % 256 for i in range(w * h * 3))
    with tempfile.TemporaryFile(buffering=0) as source, Image.frombytes("RGB", (w, h), pixels) as pattern:
        pattern.save(source, "JPEG", quality=91, subsampling=2)
        source.flush()
        source.seek(0)
        with Image.open(source, formats=["JPEG"]) as image:
            for orientation in (1, 2):
                with band(image, orientation, 0, h) as full:
                    expected = full.tobytes()
                actual = bytearray()
                for _, stripe in jpeg_rows(source, w, h, orientation):
                    with stripe:
                        actual.extend(stripe.tobytes())
                if actual != expected:
                    raise RuntimeError()


def run():
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_CPU, (10, 11))
    if sys.platform == "linux":
        resource.setrlimit(resource.RLIMIT_AS, (202 * MiB, 202 * MiB))
    if sys.argv[1:] == ["--check"]:
        if not all(features.check(x) for x in ("jpg", "zlib", "webp")):
            raise RuntimeError()
        if os.environ.get("ZIMAGE_NATIVE_DJPEG"):
            check_jpeg()
        print("Raster decoder available")
        return
    request = json.loads(sys.stdin.buffer.readline(32768))
    action = request["action"]
    size = request["size"]
    fmt = request["format"].upper()
    if not (0 < size <= 10 * MiB and fmt in ("JPEG", "PNG", "WEBP")):
        raise ValueError()
    if request.get("streamJPEG"):
        try:
            stream_sample(request, size)
        except Exception:
            # The full decoder could still read this input when capacity
            # returns. Tool failures are not evidence of an invalid upload.
            sys.exit(75)
        return
    raw = sys.stdin.buffer.read(size + 1)
    if len(raw) != size:
        raise ValueError()
    with io.BytesIO(raw) as stream, Image.open(stream, formats=[fmt]) as image:
        del raw
        width, height = image.size
        if (width, height) != (request["width"], request["height"]):
            raise ValueError()
        if width * height > Image.MAX_IMAGE_PIXELS or getattr(image, "n_frames", 1) != 1:
            raise ValueError()
        if action == "validate" and fmt == "JPEG":
            # Decode every scan, including progressive scans, with libjpeg's
            # reduced IDCT. The uploaded bytes and source dimensions never change.
            image.draft("RGB", (max(1, width // 8), max(1, height // 8)))
        image.load()
        if action == "validate":
            sys.stdout.buffer.write(b"OK")
        elif action == "sample":
            sample(request, full_rows(image, request["orientation"]))
        elif action == "logo" and fmt == "PNG":
            lo, hi = 255, 0
            for y in range(0, height, 16):
                with band(image, 1, y, min(height, y + 16)) as rows:
                    a, b = rows.getextrema()[3]
                    lo, hi = min(lo, a), max(hi, b)
                if lo < 255 and hi > 0:
                    break
            sys.stdout.buffer.write(b"1" if lo < 255 and hi > 0 else b"0")
        elif action == "analysis" and 1 <= request["side"] <= 2048:
            # This copy is only for text/vision analysis. Generation always uses
            # the original private file rather than this normalized image.
            image.thumbnail((request["side"],) * 2, Image.Resampling.BILINEAR)
            with band(image, request["orientation"], 0,
                      image.height if request["orientation"] < 5 else image.width) as result:
                result.info.clear()
                result.save(sys.stdout.buffer, format="PNG")
        else:
            raise ValueError()


if __name__ == "__main__":
    try:
        run()
    except (OSError, ValueError, KeyError, SyntaxError, Image.DecompressionBombError,
            Image.DecompressionBombWarning, EOFError):
        sys.exit(65)
    except Exception:
        sys.exit(75)
