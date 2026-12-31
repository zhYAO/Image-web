"""One request on stdin, no filenames, networking, credentials or persistent caches."""
import hashlib
import io
import json
import resource
import sys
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


def sample(image, request):
    orientation = request["orientation"]
    width, height = image.size if orientation < 5 else image.size[::-1]
    digest = hashlib.sha256(request["seed"].encode("utf8"))
    # Coordinates come from the same TS grid as the in-process decoder.
    # Never resize or quantize the input to calculate a fingerprint.
    grids = []
    for xs, ys in request["grids"]:
        if len(xs) > 832 or len(ys) > 832:
            raise ValueError()
        grids.append([xs, ys, 0, bytearray()])
    step = max(1, 262144 // width)
    for top in range(0, height, step):
        bottom = min(height, top + step)
        with band(image, orientation, top, bottom) as rows:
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


def run():
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_CPU, (10, 11))
    if sys.platform == "linux":
        resource.setrlimit(resource.RLIMIT_AS, (202 * MiB, 202 * MiB))
    if sys.argv[1:] == ["--check"]:
        if not all(features.check(x) for x in ("jpg", "zlib", "webp")):
            raise RuntimeError()
        print("Raster decoder available")
        return
    request = json.loads(sys.stdin.buffer.readline(32768))
    action = request["action"]
    size = request["size"]
    fmt = request["format"].upper()
    if not (0 < size <= 10 * MiB and fmt in ("JPEG", "PNG", "WEBP")):
        raise ValueError()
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
            sample(image, request)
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
