import unittest

from green import compare


class Canopy(unittest.TestCase):
    def test_clouds_never_count_as_clearing(self):
        out = compare([(1, 9)] * 4, [None, (0, 0), (4, 4), (1, 9)])
        self.assertEqual(out["observed"], 2)
        self.assertEqual(out["cells"], ["unknown", "unknown", "loss", "stable"])

    def test_reverse_dates(self):
        self.assertEqual(compare([(4, 4)], [(1, 9)])["gain"], 1)
        with self.assertRaises(ValueError):
            compare([(4, 4)], [])
