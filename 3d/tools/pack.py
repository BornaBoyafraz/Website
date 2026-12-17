"""Read and write the gzipped model files the web page loads (components/scene/unpack.ts)."""
import gzip


def write(path, data):
    open(path, "wb").write(gzip.compress(bytes(data), 9, mtime=0))


def read(path):
    raw = open(path, "rb").read()
    return gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw
