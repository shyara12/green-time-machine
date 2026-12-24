"""Compare aligned red/NIR grids with explicit missing observations."""

import json
from math import isfinite


def ndvi(pixel):
    if pixel is None:
        return None
    red, nir = pixel
    if not all(isfinite(x) and x >= 0 for x in pixel):
        raise ValueError("Expected nonnegative finite reflectance")
    return (nir - red) / (nir + red) if nir + red else None


def compare(before, after, threshold=.2):
    if not before or len(before) != len(after) or not 0 < threshold <= 2:
        raise ValueError("Expected aligned grids and a positive NDVI threshold up to 2")
    cells = []
    for left, right in zip(before, after):
        a, b = ndvi(left), ndvi(right)
        if a is None or b is None:
            cells.append("unknown")
        elif b - a >= threshold:
            cells.append("gain")
        elif a - b >= threshold:
            cells.append("loss")
        else:
            cells.append("stable")
    return dict(cells=cells, gain=cells.count("gain"), loss=cells.count("loss"),
                observed=len(cells) - cells.count("unknown"))


def experiment():
    before = [(20, 60)] * 100
    after = [(20, 60)] * 100
    for i in range(100):
        x, y = i % 10, i // 10
        if x == y or x + y == 12:
            after[i] = (40, 40)
        elif x < 4 and y > 5:
            before[i] = (35, 45)
        elif y < 3 and x > 5:
            after[i] = None
        elif x == 4 or y == 6:
            after[i] = (28, 52)
    return [dict(threshold=t, **compare(before, after, t)) for t in (.1, .25, .4, .55)]


if __name__ == "__main__":
    print(json.dumps(experiment(), indent=2))
