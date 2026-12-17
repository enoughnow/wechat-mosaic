"""Design advances for simple runs of Microsoft YaHei UI."""
import ctypes as ct
import sys
from contextlib import ExitStack
import dwrite as dw


class _FontMetrics(ct.Structure):
    _fields_ = [("units", ct.c_uint16), ("rest", ct.c_uint16 * 9)]


class _GlyphMetrics(ct.Structure):
    _fields_ = [
        ("leftSideBearing", ct.c_int32),
        ("advanceWidth", ct.c_uint32),
        ("rightSideBearing", ct.c_int32),
        ("topSideBearing", ct.c_int32),
        ("advanceHeight", ct.c_uint32),
        ("bottomSideBearing", ct.c_int32),
        ("verticalOriginY", ct.c_int32),
    ]


def advances(chars, size=14):
    """Return unrounded design advances in screen pixels for a simple text run."""
    if not isinstance(chars, str) or len(chars) > 65536:
        raise ValueError("Expected a string of at most 65536 characters")
    if not (0 < size <= 32):
        raise ValueError("Invalid font size")
    if not chars:
        return []
    if sys.platform != "win32":
        raise OSError("DirectWrite requires Windows")
    with ExitStack() as stack:
        _, face = dw._font_face(stack)
        # IDWriteFontFace::GetMetrics is void, unlike the HRESULT methods.
        table = ct.cast(face, ct.POINTER(ct.POINTER(ct.c_void_p)))[0]
        metrics = _FontMetrics()
        ct.WINFUNCTYPE(None, ct.c_void_p, ct.POINTER(_FontMetrics))(table[8])(
            face, ct.byref(metrics)
        )
        if not metrics.units:
            raise ValueError("Invalid font design units")
        n = len(chars)
        cps = (ct.c_uint32 * n)(*map(ord, chars))
        ids = (ct.c_uint16 * n)()
        out = (_GlyphMetrics * n)()
        indices = dw._method(face, 11, ct.c_void_p, ct.c_uint32, ct.c_void_p)
        dw._check(indices(face, cps, n, ids), "GetGlyphIndices")
        measure = dw._method(face, 10, ct.c_void_p, ct.c_uint32, ct.c_void_p, ct.c_int32)
        dw._check(measure(face, ids, n, out, 0), "GetDesignGlyphMetrics")
        if 0 in ids:
            raise ValueError("Missing glyph in the selected font")
        return [m.advanceWidth * size / metrics.units for m in out]
