"""Small permutation graphs exercise the audit's depth and two-cost contract."""
from contextlib import redirect_stdout
from io import StringIO
import json
import unittest
from unittest.mock import patch

import recon_roux_oracle as oracle


class Cycle:
    def __init__(self, size, jumps):
        self.size, self.jumps = size, jumps

    def permutation(self, word):
        jump = self.jumps[word[0]] * (-1 if word.endswith("'") else 1)
        return [(p + jump) % self.size if p < self.size else p for p in range(54)]


class CompleteBudget(unittest.TestCase):
    def search(self, geometry, words, requests):
        with patch.object(oracle, 'TRACKED', (0,)), patch.object(oracle, 'WORDS', words):
            with redirect_stdout(StringIO()):
                return oracle.search(geometry, requests)

    def test_long_witness_and_no_improvement_are_both_covered(self):
        answers, depth = self.search(Cycle(54, {'R': 1}), ['R', "R'"], {
            bytes([11]): [('shorter', 12, 12), ('equal', 11, 11),
                          ('htm_only', 11, 12), ('over_htm', 12, 10)],
            bytes([13]): [('long', 14, 14)],
        })
        self.assertEqual(depth, 14)
        self.assertEqual(set(answers), {'shorter', 'htm_only', 'long'})
        self.assertEqual(answers['long'].split(), ["R'"] * 13)
        self.assertEqual(oracle.cost(answers['long']), (13, 13))

    def test_later_depth_can_improve_htm(self):
        answers, depth = self.search(Cycle(30, {'M': 3, 'R': 2}),
                                     ['M', "M'", 'R', "R'"], {
            bytes([6]): [('stm', 3, 4), ('htm', 4, 3)],
        })
        self.assertEqual(depth, 4)
        self.assertEqual(oracle.cost(answers['stm']), (2, 4))
        self.assertEqual(oracle.cost(answers['htm']), (3, 3))

    def test_exhausted_graph_still_covers_the_full_budget(self):
        answers, depth = self.search(Cycle(4, {'R': 1}), ['R', "R'"], {
            bytes([2]): [('shortest', 2, 2), ('long_budget', 13, 13)],
        })
        self.assertEqual(depth, 13)
        self.assertEqual(set(answers), {'long_budget'})

    def test_corner_skip_has_both_a_witness_and_an_exhausted_budget(self):
        records = [json.loads(line) for line in
                   (oracle.ROOT / 'testdata/recon/roux-1000.jsonl').read_text().splitlines()]
        geometry = oracle.Geometry(3)
        for identifier, expected in ((124, True), (424, False)):
            with self.subTest(solve=identifier), redirect_stdout(StringIO()):
                record = records[identifier - 1]
                step = record['steps'][1]
                _, state, roll = oracle.position_key(geometry, record, step)
                held = geometry.replay(state, roll)
                stm, htm = oracle.cost(' '.join(record['solve'].split()[step['start']:step['end']]))
                answer = oracle.search_corners(geometry, held, stm, htm)
                self.assertEqual(answer is not None, expected)
                if answer is not None:
                    end = geometry.replay(held, answer)
                    self.assertTrue(oracle.corners_stand(geometry, end))
                    self.assertTrue(all(end[p] == p for p in (48, 21, 23, 45, 51)))


if __name__ == '__main__':
    unittest.main()
