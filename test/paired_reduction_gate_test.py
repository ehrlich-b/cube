import unittest

from paired_reduction_gate import check_paired_limits


class PairedReductionLimits(unittest.TestCase):
    def test_exact_boundaries_pass(self):
        check_paired_limits(4, dict(combined_improvement=.10, uniform_improvement=.10,
                                    latency_ratio=1.10))

    def test_each_batch_and_size_has_its_own_length_gate(self):
        for n in (4, 5):
            for batch in ('combined', 'uniform'):
                row = dict(combined_improvement=.20, uniform_improvement=.20,
                           latency_ratio=1.0)
                row[batch + '_improvement'] = .099
                with self.assertRaisesRegex(AssertionError, f'{n}x{n} {batch}'):
                    check_paired_limits(n, row)

    def test_shorter_but_slower_fails(self):
        with self.assertRaisesRegex(AssertionError, 'latency'):
            check_paired_limits(5, dict(combined_improvement=.30, uniform_improvement=.30,
                                        latency_ratio=1.101))
