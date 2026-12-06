"""Resize embedded textures and write a smaller GLB next to the source model."""

import io
import json
import struct
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "fpv_drone.glb"
DST = ROOT / "fpv_drone.web.glb"
MAX_SIDE = 1024
WEBP_QUALITY = 68


def load_glb(path):
    data = path.read_bytes()
    magic, version, length = struct.unpack_from("<III", data, 0)
    if magic != 0x46546C67 or version != 2:
        raise SystemExit("Not a glTF 2 binary")
    offset = 12
    doc = None
    blob = None
    while offset + 8 <= len(data):
        clen, ctype = struct.unpack_from("<II", data, offset)
        chunk = data[offset + 8 : offset + 8 + clen]
        offset += 8 + clen
        if ctype == 0x4E4F534A:
            doc = json.loads(chunk)
        elif ctype == 0x004E4942:
            blob = bytearray(chunk)
    if doc is None or blob is None:
        raise SystemExit("Missing JSON or BIN chunk")
    return doc, blob


def save_glb(path, doc, blob):
    json_bytes = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    if len(json_bytes) % 4:
        json_bytes += b" " * (4 - len(json_bytes) % 4)
    blob = bytearray(blob)
    if len(blob) % 4:
        blob += b"\x00" * (4 - len(blob) % 4)
    total = 12 + 8 + len(json_bytes) + 8 + len(blob)
    out = bytearray()
    out += struct.pack("<III", 0x46546C67, 2, total)
    out += struct.pack("<II", len(json_bytes), 0x4E4F534A)
    out += json_bytes
    out += struct.pack("<II", len(blob), 0x004E4942)
    out += blob
    path.write_bytes(out)


def compress_image(raw):
    im = Image.open(io.BytesIO(raw))
    im.load()
    if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
        im = im.convert("RGBA")
    elif im.mode != "RGB":
        im = im.convert("RGB")
    w, h = im.size
    if max(w, h) > MAX_SIDE:
        scale = MAX_SIDE / max(w, h)
        im = im.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, format="WEBP", quality=WEBP_QUALITY, method=2)
    return buf.getvalue(), "image/webp", (w, h), im.size


def main():
    doc, blob = load_glb(SRC)
    views = []
    for bv in doc["bufferViews"]:
        start = bv.get("byteOffset", 0)
        views.append(bytes(blob[start : start + bv["byteLength"]]))

    for index, image in enumerate(doc.get("images", [])):
        view_id = image.get("bufferView")
        if view_id is None:
            continue
        try:
            compressed, mime, old_size, new_size = compress_image(views[view_id])
        except Exception as exc:
            print(f"image {index} kept ({exc})")
            continue
        print(
            f"image {index} {old_size[0]}x{old_size[1]} -> {new_size[0]}x{new_size[1]} "
            f"{len(views[view_id]) // 1024}KB -> {len(compressed) // 1024}KB {mime}"
        )
        views[view_id] = compressed
        image["mimeType"] = mime
        image.pop("uri", None)

    packed = bytearray()
    for bv, payload in zip(doc["bufferViews"], views):
        pad = (4 - (len(packed) % 4)) % 4
        packed += b"\x00" * pad
        bv["byteOffset"] = len(packed)
        bv["byteLength"] = len(payload)
        packed += payload

    doc["buffers"][0]["byteLength"] = len(packed)
    save_glb(DST, doc, packed)
    print(f"wrote {DST.name} {len(packed) / (1024 * 1024):.2f} MB (source {SRC.stat().st_size / (1024 * 1024):.2f} MB)")


if __name__ == "__main__":
    if len(sys.argv) >= 3:
        SRC = Path(sys.argv[1])
        DST = Path(sys.argv[2])
        if len(sys.argv) >= 4:
            MAX_SIDE = int(sys.argv[3])
    main()
