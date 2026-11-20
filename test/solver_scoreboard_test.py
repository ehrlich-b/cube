import copy
import importlib.util
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('scoreboard', ROOT / 'scripts/solver_scoreboard.py')
scoreboard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scoreboard)

class ScoreboardSchemaTest(unittest.TestCase):
    def test_missing_and_nonnumeric_fields(self):
        result = json.loads((ROOT / 'docs/solver-scoreboard.json').read_text())
        scoreboard.validate(result)
        def walk(value, path=()):
            if isinstance(value, dict):
                for key, child in value.items():
                    yield from walk(child, path + (key,))
            else:
                yield path, value
        for path, value in walk(result):
            if 'length_histogram' in path:
                continue
            with self.subTest(path=path, case='missing'):
                altered = copy.deepcopy(result); parent = altered
                for key in path[:-1]: parent = parent[key]
                del parent[path[-1]]
                with self.assertRaises(ValueError): scoreboard.validate(altered)
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                with self.subTest(path=path, case='nonnumeric'):
                    altered = copy.deepcopy(result); parent = altered
                    for key in path[:-1]: parent = parent[key]
                    parent[path[-1]] = 'not a number'
                    with self.assertRaises(ValueError): scoreboard.validate(altered)

if __name__ == '__main__': unittest.main()
