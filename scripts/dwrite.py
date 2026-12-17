"""Render 32 x 32 grayscale samples from the local Windows system font."""

import ctypes as ct
import math
import sys
from contextlib import ExitStack
from uuid import UUID


_PTR = ct.c_void_p
_UINT = ct.c_uint32
_FLOAT = ct.c_float
_FACTORY2 = UUID("0439fc60-ca44-4994-8dee-3a9af7b732ec").bytes_le
_FONT = "Microsoft YaHei UI"
_LEVELS = bytes(round(value * 8 / 255) for value in range(256))


class _GlyphRun(ct.Structure):
    _fields_ = [
        ("face", _PTR), ("size", _FLOAT), ("count", _UINT),
        ("indices", ct.POINTER(ct.c_uint16)), ("advances", ct.POINTER(_FLOAT)),
        ("offsets", _PTR), ("sideways", ct.c_int32), ("bidi", _UINT),
    ]


def _method(obj, slot, *types):
    # COM vtable positions include IUnknown and all inherited methods.
    vtable = ct.cast(obj, ct.POINTER(ct.POINTER(_PTR)))[0]
    return ct.WINFUNCTYPE(ct.c_int32, _PTR, *types)(vtable[slot])


def _check(status, method):
    if status < 0:
        raise OSError(f"DirectWrite {method} failed (HRESULT 0x{status & 0xffffffff:08X})")


def _release(obj):
    if obj.value:
        _method(obj, 2)(obj)


def _font_face(stack, name=_FONT, weight=400):
    def own():
        obj = _PTR()
        stack.callback(_release, obj)
        return obj

    dll = ct.WinDLL("dwrite.dll", winmode=0x800)  # LOAD_LIBRARY_SEARCH_SYSTEM32
    create = dll.DWriteCreateFactory
    create.argtypes = [_UINT, _PTR, ct.POINTER(_PTR)]
    create.restype = ct.c_int32
    factory, collection, family, font, face = (own() for _ in range(5))
    _check(create(0, _FACTORY2, ct.byref(factory)), "DWriteCreateFactory")
    collect = _method(factory, 3, _PTR, ct.c_int32)
    _check(collect(factory, ct.byref(collection), 0), "GetSystemFontCollection")
    index, found = _UINT(), ct.c_int32()
    find = _method(collection, 5, ct.c_wchar_p, _PTR, _PTR)
    _check(find(collection, name, ct.byref(index), ct.byref(found)), "FindFamilyName")
    if not found.value:
        raise RuntimeError(f"Missing Windows font family: {name}")
    family_at = _method(collection, 4, _UINT, _PTR)
    _check(family_at(collection, index, ct.byref(family)), "GetFontFamily")
    # Normal stretch and style.
    match = _method(family, 7, _UINT, _UINT, _UINT, _PTR)
    _check(match(family, weight, 5, 0, ct.byref(font)), "GetFirstMatchingFont")
    _check(_method(font, 13, _PTR)(font, ct.byref(face)), "CreateFontFace")
    return factory, face


def render(chars, size=21, x=4.5, y=23):
    """Return 1024 row-major bytes in [0, 8] per code point of chars."""
    if sys.platform != "win32":
        raise OSError("DirectWrite requires Windows")
    if not isinstance(chars, str) or len(chars) > 65536:
        raise ValueError("Expected a string of at most 65536 characters")
    if not (0 < size <= 32 and math.isfinite(x) and math.isfinite(y)
            and abs(x) <= 64 and abs(y) <= 64):
        raise ValueError("Invalid font size or origin for a 32 x 32 glyph")
    return _texture(chars, size, x, y, 32, 32, _FONT, 400, 4, 2, False).translate(_LEVELS)


def subpixels(chars, size, name, weight=400):
    """Interleaved RGB coverage with a baseline at one em, for local profiles."""
    if sys.platform != "win32" or not 10 <= size <= 42 or len(chars) > 6016:
        raise ValueError("Invalid system profile")
    height = size + (size + 2) // 3 + 2
    # Natural symmetric filtering is a useful approximation for larger glyphs.
    cutoff = {"Microsoft YaHei": 22, "SimSun": 18}.get(name, 21)
    mode = 4 if size < cutoff else 5
    fit = 1 if name == "Microsoft YaHei" and size >= cutoff else 2
    return _texture(chars, size, 0, size, size, height, name, weight, mode, fit, True)


def _texture(chars, size, x, y, width, height, name, weight, mode, fit, lcd):
    stride = width * height * (3 if lcd else 1)
    n = len(chars)
    if not n:
        return b""
    with ExitStack() as stack:
        factory, face = _font_face(stack, name, weight)
        points = (_UINT * n)(*map(ord, chars))
        glyphs = (ct.c_uint16 * n)()
        indices = _method(face, 11, _PTR, _UINT, _PTR)
        _check(indices(face, points, n, glyphs), "GetGlyphIndices")
        rect = (ct.c_int32 * 4)(0, 0, width, height)
        run = _GlyphRun(face, size, 1, glyphs, ct.pointer(_FLOAT(21)), None, 0, 0)
        analyze = _method(factory, 30, _PTR, _PTR, _UINT, _UINT, _UINT, _UINT,
                          _FLOAT, _FLOAT, _PTR)
        pixels = (ct.c_ubyte * (stride * n))()
        for i in range(n):
            run.indices = ct.cast(ct.byref(glyphs, 2 * i), ct.POINTER(ct.c_uint16))
            analysis = _PTR()
            # IDWriteFactory2. The texture type must agree with the buffer stride.
            _check(analyze(factory, ct.byref(run), None, mode, 0, fit, int(not lcd), x, y,
                           ct.byref(analysis)), "CreateGlyphRunAnalysis")
            try:
                texture = _method(analysis, 4, _UINT, _PTR, _PTR, _UINT)
                _check(texture(analysis, int(lcd), rect, ct.byref(pixels, stride * i), stride),
                       "CreateAlphaTexture")
            finally:
                _release(analysis)
    return bytes(pixels)
