"""Independent integer-coordinate oracle; no production imports or verdicts."""
import re

ORDER = "FBLRUD"
COLORS = "BGORYW"
CFEN_ORDER = (4, 3, 0, 5, 2, 1)


class Coordinates:
    def __init__(self, n):
        self.n = n
        h = n - 1
        self.addresses = []
        for face in ORDER:
            for row in range(n):
                for col in range(n):
                    a, b = 2 * col - h, h - 2 * row
                    self.addresses.append({
                        "F": ((a, b, h), (0, 0, 1)),
                        "B": ((-a, b, -h), (0, 0, -1)),
                        "L": ((-h, b, a), (-1, 0, 0)),
                        "R": ((h, b, -a), (1, 0, 0)),
                        "U": ((a, h, -b), (0, 1, 0)),
                        "D": ((a, -h, b), (0, -1, 0)),
                    }[face])
        self.index = {address: i for i, address in enumerate(self.addresses)}
        self.home = [COLORS[i // (n * n)] for i in range(6 * n * n)]

    def permutation(self, token):
        match = re.fullmatch(r"([1-9][0-9]*)?([URFDLB]w?|[MESxyz])('|2)?", token)
        if not match:
            raise ValueError(token)
        number, base, suffix = match.groups()
        turns = {None: 1, "'": -1, "2": 2}[suffix]
        if base in "xyzMES":
            if number or (base in "MES" and self.n % 2 == 0):
                raise ValueError(token)
            axis, sign = {"x": (0, 1), "y": (1, 1), "z": (2, 1),
                          "M": (0, -1), "E": (1, -1), "S": (2, 1)}[base]
            selected = lambda p: base in "xyz" or p[axis] == 0
        else:
            axis, sign = {"R": (0, 1), "L": (0, -1), "U": (1, 1),
                          "D": (1, -1), "F": (2, 1), "B": (2, -1)}[base[0]]
            depth = int(number or (2 if base.endswith("w") else 1))
            if depth > self.n:
                raise ValueError(token)
            boundary = self.n - 1 - 2 * (depth - 1)
            selected = lambda p: (sign * p[axis] >= boundary if base.endswith("w")
                                  else sign * p[axis] == boundary)

        # Clockwise about an outward normal: right-handed rotation by -90°.
        def rotate(v):
            x, y, z = v
            return ((x, z, -y), (-z, y, x), (y, -x, z))[axis]

        destinations = []
        for position, normal in self.addresses:
            if selected(position):
                for _ in range(sign * turns % 4):
                    position, normal = rotate(position), rotate(normal)
            destinations.append(self.index[position, normal])
        return destinations

    def replay(self, stickers, moves):
        # Validate every token first, so the oracle also specifies atomicity.
        permutations = [self.permutation(token) for token in moves.split()]
        state = stickers[:]
        for permutation in permutations:
            after = state[:]
            for source, destination in enumerate(permutation):
                after[destination] = state[source]
            state = after
        return state

    def cfen(self, state):
        area = self.n * self.n
        return "YB|" + "/".join("".join(state[f*area:(f+1)*area]) for f in CFEN_ORDER)
