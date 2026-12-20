"""Shared coordinate helpers: WGS84 <-> UTM50N (EPSG:32650) <-> campus-local metres (x east, y south).

Mirrors demos/nanchang-campus/src/data/coordinates.js exactly (same formulas/constants).
Origin: WGS84(115.755, 28.610).
"""
import math

A = 6378137.0
F = 1 / 298.257223563
K0 = 0.9996
E2 = F * (2 - F)
EP2 = E2 / (1 - E2)
DEG = math.pi / 180
ORIGIN = (115.755, 28.610)
LON0 = 117.0


def _meridional_arc(p):
    e4 = E2 * E2
    e6 = e4 * E2
    return A * (
        (1 - E2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * p
        - (3 * E2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * math.sin(2 * p)
        + (15 * e4 / 256 + 45 * e6 / 1024) * math.sin(4 * p)
        - (35 * e6 / 3072) * math.sin(6 * p)
    )


def wgs84_to_utm50(lon, lat):
    lon_r = lon * DEG
    lat_r = lat * DEG
    lon0 = LON0 * DEG
    s = math.sin(lat_r)
    c0 = math.cos(lat_r)
    t0 = math.tan(lat_r)
    n = A / math.sqrt(1 - E2 * s * s)
    t = t0 * t0
    c = EP2 * c0 * c0
    aa = c0 * (lon_r - lon0)
    m = _meridional_arc(lat_r)
    easting = 500000 + K0 * n * (
        aa
        + (1 - t + c) * aa ** 3 / 6
        + (5 - 18 * t + t * t + 72 * c - 58 * EP2) * aa ** 5 / 120
    )
    northing = K0 * (
        m
        + n * t0 * (
            aa ** 2 / 2
            + (5 - t + 9 * c + 4 * c * c) * aa ** 4 / 24
            + (61 - 58 * t + t * t + 600 * c - 330 * EP2) * aa ** 6 / 720
        )
    )
    return easting, northing


def utm50_to_wgs84(easting, northing):
    x = easting - 500000.0
    y = northing
    m = y / K0
    mu = m / (A * (1 - E2 / 4 - 3 * E2 ** 2 / 64 - 5 * E2 ** 3 / 256))
    e1 = (1 - math.sqrt(1 - E2)) / (1 + math.sqrt(1 - E2))
    phi1 = (
        mu
        + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * math.sin(2 * mu)
        + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * math.sin(4 * mu)
        + (151 * e1 ** 3 / 96) * math.sin(6 * mu)
        + (1097 * e1 ** 4 / 512) * math.sin(8 * mu)
    )
    c1 = EP2 * math.cos(phi1) ** 2
    t1 = math.tan(phi1) ** 2
    n1 = A / math.sqrt(1 - E2 * math.sin(phi1) ** 2)
    r1 = A * (1 - E2) / (1 - E2 * math.sin(phi1) ** 2) ** 1.5
    d = x / (n1 * K0)
    lat = phi1 - (n1 * math.tan(phi1) / r1) * (
        d ** 2 / 2
        - (5 + 3 * t1 + 10 * c1 - 4 * c1 ** 2 - 9 * EP2) * d ** 4 / 24
        + (61 + 90 * t1 + 298 * c1 + 45 * t1 ** 2 - 252 * EP2 - 3 * c1 ** 2) * d ** 6 / 720
    )
    lon = (LON0 * DEG + (
        d
        - (1 + 2 * t1 + c1) * d ** 3 / 6
        + (5 - 2 * c1 + 28 * t1 - 3 * c1 ** 2 + 8 * EP2 + 24 * t1 ** 2) * d ** 5 / 120
    ) / math.cos(phi1)) / DEG
    return lon, lat / DEG


OE, ON = wgs84_to_utm50(*ORIGIN)


def wgs84_to_local(lon, lat):
    e, n = wgs84_to_utm50(lon, lat)
    return e - OE, -(n - ON)


def local_to_wgs84(x, y):
    return utm50_to_wgs84(OE + x, ON - y)


def tile_xy(lon, lat, z):
    lon_r = lon * DEG
    lat_r = lat * DEG
    n = 2 ** z
    tx = (lon + 180.0) / 360.0 * n
    ty = (1.0 - math.log(math.tan(lat_r) + 1.0 / math.cos(lat_r)) / math.pi) / 2.0 * n
    return tx, ty


if __name__ == "__main__":
    for p in [(115.755, 28.610), (115.735, 28.598), (115.780, 28.625)]:
        loc = wgs84_to_local(*p)
        back = local_to_wgs84(*loc)
        print(p, "->", loc, "->", back)
    print("origin utm", OE, ON)
    for loc in [(-900, -700), (450, 0), (-100, -400)]:
        ll = local_to_wgs84(*loc)
        print(loc, "->", ll, "->", wgs84_to_local(*ll))
