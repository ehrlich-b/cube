# Reading a solve: where each step starts and ends

This is the rule the solve reader follows (`internal/recon`, `cube recon`). Give
it a scramble and the turns that followed. It names each step, says which turns
belong to it, and gives the known case it began from.

The rule looks at cube states and nothing else. It never counts turns to decide
anything, never matches your turns against a list of algorithms, and never uses
comments in the solve. When no step fits, it says so.

## What the reader looks at

**The cube as its centers see it.** Before anything is judged, the cube is held
so that every center is home. A rotation then changes nothing. A wide turn is
the opposite face's turn plus a rotation (`r` is an `L`). A slice is two outer
turns (`M` is `R L'`). So "home" always means "matches the centers", whatever
the grip, and steps are named by colours, not by hand positions.

**The hold.** Turns do not show which colours they move. That depends on how the
cube was held for the scramble, so the reader has to be told. It never guesses,
and it says which hold it used whenever it names a step.

- Without a hold it assumes yellow on top and blue in front, like every other
  command here. All files in `testdata/recon` use that hold, except the examples
  in `hard.jsonl` that give a `hold`.
- **Competition scrambles** start with white on top and green in front. Read them
  with `cube recon --hold white-green`. Any of the 24 holds can be given, as the
  top colour and then the front colour.
- If you turned the cube over before solving (`x2`, say), put that at the front
  of the solve, not in the scramble. It belongs to the first step.
- A wrong hold gives wrong colours and nothing else: every start, end and
  last-layer or F2L case stays the same.

**Notation.** The turns are read the way people type and paste them. A test
reads both tables below from this page and checks every row against the parser.

| Form | Written | Read as |
| --- | --- | --- |
| `faces` | `R U F D L B` | `R U F D L B` |
| `rotations` | `x y z x' y' z' x2 y2 z2` | `x y z x' y' z' x2 y2 z2` |
| `wide with w` | `Rw Uw' Fw2 Lw Dw Bw` | `Rw Uw' Fw2 Lw Dw Bw` |
| `wide in lower case` | `r u' f2 l d b` | `Rw Uw' Fw2 Lw Dw Bw` |
| `slices` | `M E' S2 M'` | `M E' S2 M'` |
| `doubles` | `R2 M2 r2` | `R2 M2 Rw2` |
| `inverses` | `R' r' x'` | `R' Rw' x'` |
| `double with a prime` | `R2' U2'` | `R2 U2` |
| `prime before the 2` | `R'2 U'2` | `R2 U2` |
| `three quarters` | `R3 U3' M3` | `R' U M'` |
| `no spaces` | `RUR'U'` | `R U R' U'` |
| `pauses` | `R . U, F...D` | `R U F D` |
| `round brackets` | `(R U R' U') F` | `R U R' U' F` |
| `square brackets` | `[R U R'] F` | `R U R' F` |
| `repeat` | `(R U R' U')3` | `R U R' U' R U R' U' R U R' U'` |
| `repeat after a space` | `(R U) 2 F` | `R U R U F` |
| `repeat with a star` | `(R U)*2 (F)×3` | `R U R U F F F` |
| `rotation after a bracket` | `(R U) x2` | `R U x2` |
| `line comment` | `R U // then (F)2 [x]` | `R U` |
| `block comment` | `R /* cross: F B */ U` | `R U` |
| `time stamp in seconds` | `12.34 R U` | `R U` |
| `time stamp in minutes` | `1:02.34 R U` | `R U` |
| `time stamp in hours` | `1:02:03.45 R U` | `R U` |
| `time stamp without decimals` | `0:12 R U` | `R U` |
| `time stamp with a penalty` | `14.34+ R U` | `R U` |
| `time stamp of a DNF` | `DNF(12.34) R U` | `R U` |
| `time stamp in square brackets` | `[0:12] R U` | `R U` |
| `time stamp in round brackets` | `(12.34) R U` | `R U` |
| `time stamp with a colon or dash` | `12.34: R U` | `R U` |
| `smart cube times` | `R@0 U'@120 r2@1350` | `R U' Rw2` |
| `typographic primes` | `R’ U′ F‘ D´ Lʼ Bʹ` | `R' U' F' D' L' B'` |
| `numbered layers` | `2R 3L'` | `2R 3L'` |

A time stamp is read only at the start of a line, and needs a `.` or a `:`, so it
is never mistaken for a turn. A smart cube's `@` and milliseconds must touch the
turn. Text pasted with several lines keeps them: a `//` comment ends at its
line's end. If a paste has lost its line breaks, a `//` comment swallows every
turn after it, and the reader cannot know that.

What could mean two things, or nothing, is an error that names the text and says
where it is: the turn counted as written (before repeats), and the line and
column in characters, all from 1.

| Written | Refused with |
| --- | --- |
| `R U Q F` | `cannot read "Q" as a turn (turn 3, line 1, column 5)` |
| `(R U)3 Q` | `cannot read "Q" as a turn (turn 3, line 1, column 8)` |
| `Ri` | `cannot read "i" in "Ri" (turn 2, line 1, column 2)` |
| `R U rw` | `cannot read "rw" as a turn (turn 3, line 1, column 5)` |
| `R4` | `cannot read "R4" as a turn (turn 1, line 1, column 1)` |
| `1. R` | `cannot read "1." as a turn (turn 1, line 1, column 1)` |
| `R 12.34` | `cannot read "12.34" as a turn (turn 2, line 1, column 3)` |
| `(R U)x2` | `"x2" right after a bracket: write ")2" for a repeat, or put a space before a rotation (turn 3, line 1, column 6)` |
| `[R, U]` | `square brackets with "," in them stand for more turns than they show: write those turns out in full (turn 2, line 1, column 3)` |
| `(R U)0` | `cannot repeat a bracket 0 times (turn 3, line 1, column 6)` |
| `4R` | `"4R": move 4R selects layer 4 outside a 3x3x3 cube (layers 1-3) (turn 1, line 1, column 1)` |
| `R /* U` | `a /* comment is never closed (turn 2, line 1, column 3)` |

Repeats are written out, and token numbers count the turns written out. `(…)x2`
with no space is refused (a repeat, or a rotation?); with a space it is a
rotation. Commutators such as `[R, U]` are refused.

**Moments.** An *open moment* is a state the cube really stood in: before the
first token, and after each one. A *hidden moment* is explained under
[Merged turns](#merged-turns).

**Rest.** Algorithms take finished pieces out and put them back. The reader only
judges a moment when the foundation is standing:

- CFOP: the four cross edges of one colour are home.
- Roux: at least one block stands.

In between, a state says nothing, and the reader draws nothing from it.

**A step ends the first time its result stands** at rest together with
everything finished before it. The next step starts right there. So:

- Top turns and rotations between two steps belong to the step that follows.
- After the last step, closing top turns and rotations belong to that last step.
- A pair that is knocked out later and put back keeps its first finish. The
  detour belongs to the step being worked on.

## CFOP

| Step | Starts | Ends at the first moment when |
|---|---|---|
| cross | at the first token | the four cross edges are home |
| pair (up to four) | where the last step ended | the cross is home and one more corner and edge are home in their slot, with all earlier pairs still home |
| OLL | when the fourth pair is home | the cross and pairs are home and the last-layer face is one colour |
| PLL | when OLL ended | the cube is solved but for a turn of the top; closing top turns are included |

### Cross, and pairs built during it

The cross ends when it stands, not when the solver stopped thinking about it.

- **Pairs already home at that moment belong to the cross.** One makes it an
  x-cross, two an xx-cross. It does not matter whether that was planned.
- **If the cross stood first and the pair went in later**, it is a cross and a
  pair, even if both were planned together.
- **A pair that is only built** (corner and edge joined in the top layer) is not
  finished. The cross step notes "pair already joined", and the pair's own step
  ends when it is in its slot.
- **A cross in the right order but turned off its centers does not stand** until
  the turn that lines it up.
- If a pair home at the cross is knocked out for good and solved again later,
  the cross is read without it.

### What counts as a pair inserted

Both pieces home, the right way round, with the cross standing. One piece is
never enough.

- **Keyhole:** one piece was already home at the last rest, and only the other
  went in. It is still one pair step. The note says which piece went in last.
- **Two pairs at one moment** are one step with two names.
- **Three or more at one moment** is not CFOP. See [No step fits](#when-no-step-fits).

The case (F2L-1 to F2L-41) is read at the first rest in the step where both
pieces are in the top layer or in their own slot, at any top turn. If a piece
starts in another slot the note says so, and the case is the one met once it is
out. If that never happens at rest, the step has no case.

### Last layer: one known case or two

OLL is named by the case the cube shows when the fourth pair is home, and PLL by
the case it shows when OLL ends. Each step has one name, however it was solved.

Within a step, every open moment where the earlier parts all stand again is a
new *look*, unless only the top was turned since the last one:

- during OLL, the cross and all four pairs are home;
- during PLL, the last-layer face is one colour as well.

One look means one algorithm, as far as the cube can show. With more than one,
the reader lists the case met at each look. A two-look OLL is one OLL step with
two looks; it is not two OLL steps.

Five listed algorithms are two shorter ones in a row, and do stand with every
pair home in between: OLL-2, OLL-3, OLL-4, OLL-41, OLL-42. They read as two
looks, because no state can show whether the solver saw one case or two. The
step's own name is right either way. The Y permutation is also two OLL
algorithms, but the top is not one colour between them, so it is one PLL look.

### Skips, and edge control

- **OLL skip:** the last-layer face is one colour when the fourth pair goes in.
- **PLL skip:** the cube is solved, but for a top turn, when OLL ends. An
  algorithm that finishes both at once reads as OLL and a PLL skip.
- **Cross skip:** the scramble left the cross done.
- A skip takes no turns, except a closing top turn on a PLL skip, and has no case.
- **Edge control:** if all four top edges are oriented when OLL starts, the note
  says "edges already oriented". The cube cannot show whether that was skill or
  luck, so the reader reports the fact. If only two are, it is an ordinary case.

## Roux

A block is a side center, the three edges and the two corners around it: the
bottom edge, the two middle edges and the two bottom corners.

| Step | Starts | Ends at the first moment when |
|---|---|---|
| first block | at the first token | one block stands |
| second block | where the last step ended | the opposite block, on the same bottom colour, stands lined up with the first |
| CMLL | when both blocks stand | both blocks stand and the four top corners are right with them, but for a top turn |
| EO | when CMLL ended | the top and bottom centers are on top and bottom, and each of the six edges left shows a top or bottom colour there |
| left-right | when EO ended | the top-left and top-right edges are also right with their corners |
| last four | when left-right ended | the cube is solved |

- **A block stands when its own pieces agree with each other and their side
  center.** The middle layer's centers may be off, because Roux puts them right
  last. Turning the block's own side carries it along whole, so that turn cannot
  finish it or break it.
- Any part already done when its turn comes is a skip.
- CMLL is named by how the corners are twisted: O, H, Pi, U, T, L, AS or S. The
  reader does not number the forty-two full cases. Looks work as in OLL.

## CFOP or Roux, and which colours

The reader tries all six cross colours and all twelve pairs of blocks, using open
moments only, and keeps the readings that fit. A solved cube must be carried to
its end. For each choice, and then between choices:

1. The reading with the most separate steps wins.
2. Within one choice, next comes the reading that lost finished pairs least
   often, then the one whose steps finish earliest.
3. Between colours, the choice whose four pairs (or two blocks) were complete
   first wins.
4. Between CFOP and Roux, it is CFOP if the cross stood before both blocks did.

Every CFOP first two layers contains two blocks, and a Roux block can make a
stray cross by luck. This is what tells them apart.

That is for a solve that ends solved. An unsolved one is read differently; see
[Wrong turns](#wrong-turns).

## Wrong turns

One wrong turn wrecks everything after it, and in the wreckage a cross or a
block can stand by luck. So when the cube is not solved at the end:

1. The reader looks for one change that would make the solve end solved: a turn
   made another way, left out, or added. It tries every place, and checks the
   end state only.
2. If there is one, the method and colours are read from the solve *with* that
   change. The steps are still those of the turns as written. The reader says
   which turn may be wrong, and any step that ends after it carries a caution.
   If no step ended before it, no step is named.
3. If there is none, nothing vouches for the later steps. The reading whose first
   step ends first wins, then the one with more steps. Two that do equally well
   are both dropped. The reader warns that steps after a wrong turn may stand by
   luck, or, when only one step is named, that one step does not show the method.

A PLL that stops one top turn short needs none of this and gets its own note.

Solve 281 of `cfop-2000.jsonl` with turn 7 made `R'` instead of `R` reads as
`cross white` for turns 1 to 6 and `unread` from there, with "turn 7 (R') may be
wrong: with R there the solve would end solved". A yellow cross also stands at
turn 68. It is not named.

## Merged turns

People leave out turns that cancel. `… R'` then `R2 …` is written `R`, so the
state at the end of the first step was never stood in. After method and colours
are settled, the reader also looks at hidden moments:

- **Inside a turn.** The end lies part-way through a written turn. That token is
  *shared*: it is the last token of one step and the first of the next. Turns in
  a row on one axis commute, so they are searched together. That covers slices
  and wide turns too: `r'` then `M2` written `R' M'` ends inside the `M'`.
- **One turn off the path.** `… R'` then `R …` vanished. The end is one turn away
  from where the solve stood. The step is marked as having *a closing turn
  cancelled*.

Three limits keep this from inventing steps:

- A hidden moment counts only if no open moment beside it has the same parts.
- The cross and the first block must end at an open moment.
- A hidden moment must lead to a later step. Nothing after it, no name.

When several turns in a row vanish, the true end is out of sight, and the reader
gives the best reading of what is left. That goes wrong in two ways.

**Two steps read as one.** The first swallows the second, which then reads as a
skip, or as an x-cross or two pairs at once. The turns alone cannot tell this
from a real one, so every such reading carries a caution. To write it, the
reader puts cancelled turns back at each moment of the stretch: up to three, or
two when a pair joined the cross or another pair, since three turns take out any
pair. The caution says one of two things:

- *may be more than one step*: with those turns back, the cube stands with only
  some of the steps done. The caution names what would be left to do.
- *right unless more than 3 turns cancelled out here*: nothing was found.

Solve 21 of `cfop-2000.jsonl`, with its cancelling turns merged, is OLL-5 and
then PLL-Gd. The reading loses the PLL and says so:

```
34-54 | oll OLL-5 Left Square | F R U R' U' F' L F U F' L' B2 Uw' B U' B' U B' Uw B2 | 20 HTM, 20 STM | looks: OLL-5, then OLL-45; CAUTION: may be more than one step: with 2 cancelled turns put back, the cube stands with oll done and PLL-Gd to do
54-54 | pll (skip) | 0 HTM, 0 STM | CAUTION: may be more than one step: with 2 cancelled turns put back, the cube stands with oll done and PLL-Gd to do
```

**The same steps, one ended elsewhere.** The written turns also pass through
another state that finishes the step. The pair is then a turn or more shorter,
and the case after it has another name. That name is right for the state the
solve stood in, but it may not be the case the solver saw. Every reading with a
*shared* or *cancelled* mark says so in one caution for the whole solve. It does
not pick out a step, because nothing in the turns does: a search near the path
finds another such state in almost half of the solves that were read correctly.
A reading with no mark can have it too, more rarely, and then nothing is said.

This cuts both ways. A last pair inserted to force an OLL skip can be
turn-for-turn the same as an insertion and an OLL with a cancelled turn. The
reader then names the two steps.

## Turns made and taken straight back

People turn a layer and turn it back, or try two turns and undo both. Those
turns change nothing, but they are read like any other:

- **A result that stands among them has stood.** The cube was really there, so
  the step ends there, which can be a turn or two before the turn meant to finish it.
- **No merged end is looked for among them.** Turns taken back and turns merged
  away are opposites; a hidden moment there would be a state nobody stood in.
- **What they broke is not held against a reading**, and the reader looks past
  them for what comes next.

A single extra turn that is never taken back is a [wrong turn](#wrong-turns).

## What each step gives

Besides its bounds, a step has its `moves` as written and two turn counts, since
cubers count slices differently:

- **HTM** (half-turn metric, or face turns): a turn of one face, by any amount,
  is one. A slice is two faces, so `M` or `M2` is 2.
- **STM** (slice-turn metric): a slice is one.

In both, a wide turn is one and a rotation is none, and a numbered turn of all
three layers (`3Rw`) is a rotation. Turns count as written: `R R` is 2 and `R L'`
is 2 in both. A turn shared by two steps is counted by the later one, so the
steps add up to the solve, whose totals are `htm` and `stm` in the reading and
a `Total` line after the steps in the text output.

`case` is the standard number and `case_name` the site's title for an OLL or PLL
case. F2L, OLL and PLL cases have a `link` to their page; an F2L link opens the
pair's own slot when the cross is white. CMLL has no pages.

The solver's data file has F2L-1 to F2L-23 only. A pair that starts as F2L-24 to F2L-41 keeps that number, and the line adds
`then F2L-n`, the first listed case it reached. `cases` lists all it stood in.

## When no step fits

- **The whole solve:** one step called `unread`, with "fits no CFOP or Roux
  step". This is the answer for other methods, complete computer solutions and
  stray turns. A solve that ends solved must also show its steps at separate moments:
  - CFOP: at most two pairs with the cross, at most two at any later moment, and
    at least two moments that add pairs.
  - Roux: the first block before the second, corners and edges not both finished
    with the second block, and at least four separate moments in all, or five
    when the corners came with the second block.
- **The end of a solve:** if the turns after the last finished step complete
  nothing, they are `unread`, with "no step finishes in these turns". They are
  not named after what they look like the start of. Turns made after the cube
  was solved are `unread` too.
- **Another method, stopped early:** a block or a cross that stood is named,
  because it did stand, with the warning that one step does not show the method.
- **A case:** if the state is not one of the known cases, the step has no case.
- **One top turn short:** PLL keeps its name and the note says the turn is missing.

The reader judges steps, not schools. A layer-by-layer solve goes through a
cross, pairs and a last layer, so it reads as CFOP, often with long steps and many looks.

## Reading a timer's export

`cube recon --file <export>` reads every solve in a file. The format is told
from the content, never the file name:

| Format | What to export | Where the turns are |
| --- | --- | --- |
| csTimer statistics text | the session's statistics dialog, copied or saved, with "Print scramble(s) in statistics" on | the solve's comment |
| csTimer CSV | "Export CSV" in the same dialog | the `Comment` column |
| csTimer backup file | "Export" to file (JSON) | a smart cube's own record if there is one, else the comment |
| plain list | one `scramble<TAB>solution` per line; blank lines and lines starting `#` are skipped | the second column |
| JSON lines | one object per line with `scramble` and `solve` (and, if wanted, `id`), as `cube gen-solves` writes | the `solve` field |

csTimer has no field for a solution: write it in the solve's comment, in any of
the notation above. csTimer scrambles are competition scrambles, so its files
are read with `--hold white-green` unless another hold is given; a plain list
and JSON lines keep `yellow-blue`. The output says which was used. Turn the cube over at the
start of the solve (`x2`, say) as you did.

- A solve with no comment, or a comment in prose, is listed as recording no
  turns, with the start of the comment. A comment that cannot be read is prose
  if it holds fewer than 8 turns (`lockup`, `Sub 10`, `Dropped it`); with 8 or
  more it is a solve with a mistake, and is an error for that solve. Counted are
  the turns of every word that can be read by itself and, in any other word, every
  run of 4 or more, so a solve typed without spaces counts too. Label lines with a `//` comment, not `cross:`. In a
  plain list every unreadable solution is an error. The other solves are still
  read either way. A comment that reads as turns in full is read, however short.
- `--json` writes one object per line: `solve`, `time`, `session` if any, and
  `reading`, `error` or, for a solve with no turns, `comment`.
- The command fails, after printing everything, if a solve could not be read or
  none had turns.
- A backup file's sessions are read in the order of their numbers. A smart
  cube's solve of another puzzle is refused; a solve typed in a comment is read
  as 3×3 whatever its session held.
- A file over 32 MB is refused. In the statistics text a solve starts at every
  numbered time line outside a comment, whatever its number, so a list with a
  solve cut out, or several lists pasted together, lose nothing. A comment ends
  at `]` and three spaces; one that holds that and, on a later line, a number and
  a time would be cut there. Any other text after a solve, except the header of
  a following list, is an error that names its line.

The formats follow what csTimer's own code writes; no code of it is used (it is
GPL, this project MIT). The files `cstimer.txt`, `cstimer.csv`,
`cstimer-backup.txt` and `solves.tsv` in `testdata/recon` are made from
generated solves, not from anyone's session; a test rebuilds them, reads all of
them and compares every step with the generator's record.

## A better option for each step

`cube recon --better` adds, under each step, what would have done it in fewer
turns. Every suggestion is replayed on the cube as it stood when the step began,
and is left out unless it gets the step done.

**What a suggestion must do.** Everything the step got must be there at its end:
the cross, every pair that stood, the top turned if it was, and the solved cube
if the step left it solved. So a pair that also gave an OLL skip is only
replaced by turns that keep the skip, and an OLL that solved the cube only by
turns that solve it.

**What is shorter.** Turns are counted as for the steps, in HTM and STM
([What each step gives](#what-each-step-gives)). A suggestion is shorter if it
uses fewer in one and no more in the other: an H perm done with slices is 7
slice turns, so a 10-turn face-turn one is not an improvement. Rotations are
free. "Saves" is the step's turns less the suggestion's, less any turn that had
merged with a neighbouring step and would have to be made after all. Where a
step began part-way through a written turn, the line says which turn to make
first (`first` in JSON), and that turn is counted. Turns are written for the
way the cube is held when the step begins, with a rotation first only if one is
needed.

**What is looked at, by step.**

| Step | Listed by the site | Searched |
| --- | --- | --- |
| cross | — | `cube find`: face turns |
| pair | the page of its case | `cube find`: face turns |
| OLL, PLL | the pages' algorithms | — |
| OLL, against OLL and PLL together | any listed algorithm that solves the whole last layer | — |
| first block | — | face turns |
| second block | — | `U`, `M` and the other block's side, single or wide |
| CMLL | any listed last-layer algorithm that gets the corners | — |
| EO, left-right, last four | — | `U` and `M` |

- **The published algorithm** is the first one on the page of the case that was
  read. It is named, with its turns, at every step where a case was read, and
  written out only when it, or another way on that page, is shorter from where
  your cube stood, counting the turns that set it up, and keeps all the step
  got. A step with no case (two pairs at once, or a pair that was never seen in
  the top or its own slot) has no page to name. For a pair the page is the one for the slot the pair goes into *as
  you hold the cube*, such as `F2L-7-BL`. The `link` of the step goes by colour
  and can name another slot. If a piece had to be got out of another slot, the
  case is met part-way, and the suggestion is your turns up to then followed by
  the page's.
- **Whose algorithm it is.** OLL and PLL pages mark a few of their ways as well
  known; the rest were found by the site's computer search. The two are kept
  apart everywhere: a computer-found one is shown only when it beats the known
  ones. F2L pages mark none, so their ways other than the first count as listed.
- **One look** ends the last layer with one algorithm in place of an OLL and a
  PLL. `one_look` is one people know; `one_look_computer` is a computer-found
  sequence that the site lists under an OLL case, and is not something to learn
  as that case. It is an alternative to the OLL and PLL suggestions, and its
  saving is never added to theirs.
- **The searches** find the fewest turns for that step alone, at most 10 (14 for
  second blocks and the last six edges), and never more than the step used.
  `cube find` is used because the optimal tables planned for this repo are not part of it yet. It
  takes face turns only, and so does the first-block search.
- **Time.** One search runs at most `--better-limit`, 1s unless you say
  otherwise. A step whose search was cut off says so, in text and as
  `search_stopped`; it then says "nothing shorter found in 1s", never just
  "nothing shorter found".

**The other answers.** `nothing shorter found` means everything above was looked
at. `not searched` means it was not: turns no step explains, two blocks finished
by the same turns, or, should it ever happen, merged turns that cannot be
counted or a page whose ways could not be tried.

**Fewer turns is not always faster in the hand.** A shorter algorithm can need
awkward turns or a regrip. And a different ending leaves the cube differently for
the next step, so what the steps save does not add up to a shorter solve.

**Adding up.** `--file solves.jsonl --better --summary` prints, for each kind of
step, the mean turns as done and with the best suggestion, how often each kind of
suggestion applies, and the last layer done four ways. `--json` prints the same
sums.

**The built-in table.** `internal/recon/published.tsv` holds the pages'
algorithms, by page and by what they solve. Of the OLL and PLL ways it leaves out
only those that another one for the same thing beats or equals in both counts. A
step that got more than its name says, such as an OLL that left a PLL skip, is
looked up by the whole last layer. It is made from the site's files by
`RECON_UPDATE=1 go test ./internal/recon -run TestPublishedMatchesSite`, and
that test fails when the two no longer agree.

**How it is tested.** `go test ./internal/recon/ -run TestBetter -v` judges every
suggestion with the engine's cube: it replays the scramble, your turns up to the
step and the suggestion, and expects the state your turns reached, or one with
that step done and the earlier ones intact. It expects a page to be named for
every case read, also in 600 solves with their cancelling turns merged. It counts the turns again from the
text and looks up each published algorithm in the site's files. Another test
tries every OLL and PLL way of those files, one by one, on about 900 steps, those
before a skip above all, and expects nothing shorter than what is shown. The judge runs on 300
CFOP and 100 Roux solves made for it, on merged turns, other grips, crosses of
all six colours and turns wasted on purpose, and checks that it notices a broken
suggestion.

### What it adds up to

`cube recon --file testdata/recon/cfop-2000.jsonl --better --summary`, mean face
turns (HTM) a step, as done and with the best suggestion for that step. The
figures are from a run with `--better-limit 30s`, in which no search was cut off.
At the default 1s some are on a busy machine: one run at a load above 70 cut off
91, and the pair mean was 6.07 in place of 6.05.

| Step | Solves' own | With the best suggestion | Steps with a shorter one |
| --- | --- | --- | --- |
| cross | 5.79 | 5.79 | 0% |
| pair | 9.20 | 6.05 | 87.5% |
| OLL | 10.92 | 9.28 | 63.6% |
| PLL | 13.73 | 11.71 | 64.7% |

How often each kind of suggestion is there to take (a step can have several):

| Step | page's lead | other known | computer-found | search |
| --- | --- | --- | --- | --- |
| pair (of 7,988) | 3,051 | 2,956 | — | 6,993 |
| OLL (of 2,000) | 401 | 623 | 481 | — |
| PLL (of 2,000) | 105 | 837 | 1,163 | — |

The last layer of the 1,962 solves with both an OLL and a PLL, mean HTM. These
are alternatives:

| Last layer | HTM |
| --- | --- |
| as done | 24.89 |
| best OLL, then best PLL | 21.18 |
| or one known algorithm, where shorter (there is one for 40 solves, 2.0%) | 20.97 |
| or a computer-found one, where shorter (any listed one for 1,247, 63.6%) | 16.08 |

So the large one-look saving is almost all computer-found. Those sequences are
also hard to learn: 991 different ones cover the 1,214 layers where they beat
every known option, and the 20 most frequent cover 63 of them (5.2%).

A second seed (4242, 2,000 new solves) gives the same picture: pairs 9.20 to
6.05, OLL 10.97 to 9.24, PLL 13.74 to 11.73, one look known for 1.9%.

**Read these with the generator in mind.** Its crosses are already shortest, so
0% of them improve, and its last layers come from this repo's own database. In
the hand-built solves 31 of 48 crosses can be shortened. Roux over
`roux-1000.jsonl`: CMLL goes from 12.73 to 9.23 HTM (89% shorter), 32.9% of
second blocks are shortened, and first blocks and the last six edges hardly ever,
because that generator already makes them shortest.

**Savings do not carry over in full, in either direction.** Taking the suggested
OLL and then solving the PLL it leaves by its page's lead (382 solves) saves 2.06
turns over the two steps, where the OLL step alone saves 2.54. Taking the
suggested last pair and then both layers by their pages' leads (497 solves)
saves 3.86 turns, where the pair alone saves 3.35; part of that is the leads
being shorter than the solver's last layer.

**The limits.** Of 1,999 pair searches without a depth cap, the shortest is
within 7 turns for 94.1%, 8 for 99.4% and 10 for 99.95%; 95.9% finished within
100 ms, 98.9% within 300 ms and 99.75% within 1 s, on a machine with a load
above 70. So 10 turns and 1 s lose very little. One single solve with `--better`
takes a median 0.2 to 0.6 s there.

## Worked examples

These come from the generated files in `testdata/recon`; the number is the
solve's `id`. Each line gives the tokens covered (from, to), the step, its turns
and any notes. A test checks every block against the reader.

A cross with a pair already joined, four pairs, and one OLL look. The PLL algorithm stood at a second case half-way, so it took two looks. The last `U'` closes the PLL step.

```recon cfop-2000 48
0-7 | cross white | B' D2 L' F' D L B | 7 HTM, 7 STM | green-orange pair already joined
7-10 | pair blue-orange F2L-3 | L' U' L | 3 HTM, 3 STM
10-14 | pair green-orange F2L-1 | U L U' L' | 4 HTM, 4 STM
14-22 | pair green-red F2L-14 | U' B U' B' U B U B' | 8 HTM, 8 STM
22-30 | pair blue-red F2L-17 | U' R U2 R' U' R U R' | 8 HTM, 8 STM
30-41 | oll OLL-19 Little Lightning | S' U F U F' U' S F' L F L' | 13 HTM, 11 STM
41-61 | pll PLL-Ra Ra perm | L2 D L D' L B2 Lw' B Lw B2 L F' L B2 L' F L B2 L2 U' | 20 HTM, 20 STM | ends with a top turn; looks: PLL-Ra, then PLL-Ab
```

An x-cross: blue-orange was home when the cross first stood. Only three pair steps follow.

```recon cfop-2000 191
0-5 | cross white, blue-orange | B' L' F' B2 D | 5 HTM, 5 STM | x-cross; CAUTION: right unless more than 2 turns cancelled out here
5-14 | pair green-orange F2L-12 | U Dw L' U2 L Dw' L U L' | 9 HTM, 9 STM
14-19 | pair green-red F2L-1 | U2 U B U' B' | 5 HTM, 5 STM
19-28 | pair blue-red F2L-22 | U2 U2 F' U' F U' F' U F | 9 HTM, 9 STM
28-34 | oll OLL-45 Cross OLL | L F U F' U' L' | 6 HTM, 6 STM
34-48 | pll PLL-Na Na perm | F U' B U2 F' U B' F U' B U2 F' U B' | 14 HTM, 14 STM
```

An x-cross, with a second pair joined on top but not yet in. That pair is its own step.

```recon cfop-2000 1034
0-6 | cross white, blue-red | B' U' F2 B' L2 R | 6 HTM, 6 STM | x-cross; blue-orange pair already joined; CAUTION: may be more than one step: with 2 cancelled turns put back, the cube stands with only the cross done
6-10 | pair blue-orange F2L-2 | U' L' U L | 4 HTM, 4 STM
10-19 | pair green-red F2L-8 | U2 U R' U2 R U R' U2 R | 9 HTM, 9 STM
19-28 | pair green-orange F2L-8 | U' U B' U2 B U B' U2 B | 9 HTM, 9 STM
28-36 | oll OLL-24 T | Bw U B' U' Bw' R B R' | 8 HTM, 8 STM | edges already oriented
36-46 | pll PLL-Z Z perm | U M2 U M2 U M' U2 M2 U2 M' | 15 HTM, 10 STM
```

Both pieces of the second pair were stuck in other slots. The case is the one met after they were freed. The last pair happened to leave the top all yellow: OLL skip.

```recon cfop-2000 595
0-7 | cross white | F B' U' D' F2 B' R | 7 HTM, 7 STM
7-18 | pair blue-red F2L-28 | R U' R' U' F' U2 F U' F' U F | 11 HTM, 11 STM | then F2L-20
18-30 | pair green-orange F2L-9 | B U' B' U' U B' U' B U' B' U' B | 12 HTM, 12 STM | started with the corner and edge in another slot
30-39 | pair blue-orange F2L-7 | U' U' F U2 F' U' F U2 F' | 9 HTM, 9 STM
39-48 | pair green-red F2L-20 | U2 U' R' U2 R U' R' U R | 9 HTM, 9 STM | CAUTION: may be more than one step: with 3 cancelled turns put back, the cube stands with all pairs done and OLL-37 to do
48-48 | oll (skip) | 0 HTM, 0 STM | CAUTION: may be more than one step: with 3 cancelled turns put back, the cube stands with all pairs done and OLL-37 to do
48-62 | pll PLL-T T perm | L U L' U' L' B L2 U' L' U' L U L' B' | 14 HTM, 14 STM
```

OLL left the cube solved: PLL skip. OLL-39 was done as two algorithms, and the cube stood at OLL-44 between them.

```recon cfop-2000 91
0-6 | cross white | R' D2 R' B' D F' | 6 HTM, 6 STM
6-18 | pair green-orange F2L-26 | L U L' U' U B' U' B U' B' U' B | 12 HTM, 12 STM | then F2L-9
18-30 | pair blue-red F2L-8 | F U F' U U F' U2 F U F' U2 F | 12 HTM, 12 STM | started with the edge in another slot
30-41 | pair blue-orange F2L-5 | B U B' U' F U F' U' F U2 F' | 11 HTM, 11 STM | started with the edge in another slot
41-49 | pair green-red F2L-28 | B U B' U' U' R' U R | 8 HTM, 8 STM | then F2L-2
49-62 | oll OLL-39 Big Lightning | F U F' U F U2 F' Fw R U R' U' Fw' | 13 HTM, 13 STM | looks: OLL-39, then OLL-44
62-62 | pll (skip) | 0 HTM, 0 STM | CAUTION: right unless more than 3 turns cancelled out here
```

Two looks in OLL. The step keeps the name of the case it began from.

```recon cfop-2000 21
0-6 | cross white | F2 B R' B' L' R2 | 6 HTM, 6 STM
6-14 | pair green-red F2L-6 | U R' U' R U R' U2 R | 8 HTM, 8 STM
14-22 | pair blue-orange F2L-17 | U2 F U2 F' U' F U F' | 8 HTM, 8 STM
22-26 | pair blue-red F2L-4 | U R U R' | 4 HTM, 4 STM
26-35 | pair green-orange F2L-14 | U2 U' L U' L' U L U L' | 9 HTM, 9 STM
35-47 | oll OLL-5 Left Square | F R U R' U' F' L F U F' U' L' | 12 HTM, 12 STM | looks: OLL-5, then OLL-45
47-59 | pll PLL-Gd Gd perm | L U L' B2 Uw' B U' B' U B' Uw B2 | 12 HTM, 12 STM
```

The `y` between the second and third pair belongs to the third. `Dw` inside a pair is a top turn and a rotation. PLL skip.

```recon cfop-2000 154
0-7 | cross white | F' R D' B L D' F | 7 HTM, 7 STM
7-15 | pair blue-orange F2L-14 | U' F U' F' U F U F' | 8 HTM, 8 STM
15-23 | pair green-orange F2L-16 | L U' L' U Dw L' U' L | 8 HTM, 8 STM
23-32 | pair green-red F2L-17 | y U B U2 B' U' B U B' | 8 HTM, 8 STM
32-41 | pair blue-red F2L-21 | U' U2 R U R' U R U' R' | 9 HTM, 9 STM
41-48 | oll OLL-27 Sune | F U F' U F U2 F' | 7 HTM, 7 STM | edges already oriented
48-48 | pll (skip) | 0 HTM, 0 STM | CAUTION: right unless more than 3 turns cancelled out here
```

OLL ends before the `x'`, which only changes the grip, so it opens PLL.

```recon cfop-2000 164
0-7 | cross white | F L' U' B L' F2 R' | 7 HTM, 7 STM
7-16 | pair green-orange F2L-7 | U' U' L U2 L' U' L U2 L' | 9 HTM, 9 STM
16-25 | pair blue-orange F2L-20 | U2 U' L' U2 L U' L' U L | 9 HTM, 9 STM
25-34 | pair blue-red F2L-15 | U2 F' U F U' Dw' F U F' | 9 HTM, 9 STM
34-46 | pair green-red F2L-31 | y' B U B' U R' U R U' R' U' R | 11 HTM, 11 STM | then F2L-13
46-58 | oll OLL-36 Wario | L' U' L U' L' U L U Rw U' L' U | 12 HTM, 12 STM
58-70 | pll PLL-Ub Ub perm | x' L2 U L U L' U' L' U' L' U L' | 11 HTM, 11 STM
```

OLL skip. The `U'` after the last pair belongs to PLL.

```recon cfop-2000 3
0-6 | cross white | B' R' F D' B2 L | 6 HTM, 6 STM
6-14 | pair green-red F2L-7 | U' B U2 B' U' B U2 B' | 8 HTM, 8 STM
14-23 | pair blue-orange F2L-12 | U Dw F' U2 F Dw' F U F' | 9 HTM, 9 STM
23-34 | pair green-orange F2L-24 | R U' R' U B' U' B U B' U2 B | 11 HTM, 11 STM | then F2L-6
34-46 | pair blue-red F2L-24 | R U' R' U U2 F' U' F U' F' U F | 12 HTM, 12 STM | then F2L-22; CAUTION: may be more than one step: with 3 cancelled turns put back, the cube stands with all pairs done and OLL-37 to do
46-46 | oll (skip) | 0 HTM, 0 STM | CAUTION: may be more than one step: with 3 cancelled turns put back, the cube stands with all pairs done and OLL-37 to do
46-59 | pll PLL-Ga Ga perm | U' R2 Uw R' U R' U' R Uw' R2 F' U F | 13 HTM, 13 STM
```

A plain Roux solve. The `x` that rolls the first block to the bottom left opens the second block.

```recon roux-200 5
0-7 | first block orange, white | L B' U' L' F2 D B2 | 7 HTM, 7 STM
7-19 | second block red, white | x R2 U2 R' U' R' U M2 U Rw2 U R2 | 12 HTM, 11 STM
19-30 | cmll CMLL-S | F U R U' R2 F' R U R U' R' | 11 HTM, 11 STM
30-36 | eo | U M' U' M U M | 9 HTM, 6 STM
36-39 | left-right | M2 U M2 | 5 HTM, 3 STM
39-45 | last four | U M U2 M2 U2 M | 9 HTM, 6 STM
```

CMLL in two looks.

```recon roux-200 1
0-7 | first block orange, white | F2 L' D2 R B' U' B2 | 7 HTM, 7 STM
7-18 | second block red, white | x U2 Rw2 U' R U2 R U' Rw U R2 | 10 HTM, 10 STM
18-32 | cmll CMLL-AS | Fw R U R' U' Fw' F' Rw U R' U' Rw' F R | 14 HTM, 14 STM | looks: CMLL-AS, then CMLL-L
32-39 | eo | M' U M U2 M' U M | 11 HTM, 7 STM
39-43 | left-right | U M2 U M2 | 6 HTM, 4 STM
43-49 | last four | U M2 U2 M' U2 M' | 9 HTM, 6 STM
```

The corners were right when the second block ended: CMLL skip.

```recon roux-200 120
0-8 | first block orange, white | U' D' B D R' F2 U2 D' | 8 HTM, 8 STM
8-19 | second block red, white | x U2 Rw2 U2 R U2 R' U' Rw U' R | 10 HTM, 10 STM
19-19 | cmll (skip) | 0 HTM, 0 STM | CAUTION: right unless more than 3 turns cancelled out here
19-22 | eo | M U M | 5 HTM, 3 STM
22-28 | left-right | U' M U2 M U M2 | 9 HTM, 6 STM
28-32 | last four | U' M U2 M | 6 HTM, 4 STM
```

The six edges were all oriented after CMLL: EO skip.

```recon roux-200 62
0-7 | first block orange, white | D L' R' F' B' L2 U | 7 HTM, 7 STM
7-18 | second block red, white | x U Rw2 U M' U' R U' R2 U2 R' | 11 HTM, 10 STM
18-34 | cmll CMLL-U | U' F' Rw U R' U' Rw' F R U' Fw' L' U' L U Fw | 16 HTM, 16 STM | looks: CMLL-U, then CMLL-U; CAUTION: may be more than one step: with 2 cancelled turns put back, the cube stands with cmll done
34-34 | eo (skip) | 0 HTM, 0 STM | CAUTION: may be more than one step: with 2 cancelled turns put back, the cube stands with cmll done
34-37 | left-right | M2 U' M2 | 5 HTM, 3 STM
37-43 | last four | U' M2 U2 M U2 M | 9 HTM, 6 STM
```

The turn that finished EO also put both side edges right: left-right skip. The `y` belongs to EO.

```recon roux-200 140
0-8 | first block orange, white | U D2 R2 F' L' D' B U' | 8 HTM, 8 STM
8-18 | second block red, white | x U R M U Rw U' M2 U' R2 | 11 HTM, 9 STM
18-30 | cmll CMLL-AS | U R' F R U R' F' R y' R U' R' | 11 HTM, 11 STM
30-32 | eo | y M | 2 HTM, 1 STM | CAUTION: may be more than one step: with 1 cancelled turn put back, the cube stands with eo done
32-32 | left-right (skip) | 0 HTM, 0 STM | CAUTION: may be more than one step: with 1 cancelled turn put back, the cube stands with eo done
32-35 | last four | U' M2 U2 | 4 HTM, 3 STM
```

## How it is tested

`testdata/recon/cfop-2000.jsonl` holds 2,000 solves from this repo's CFOP
solver, with each step's bounds and case taken from the solver, not the reader:

```bash
go run ./cmd/cube gen-solves --method cfop --count 2000 --seed 1223 --out testdata/recon/cfop-2000.jsonl
go run ./cmd/cube gen-solves --method roux --count 200 --seed 1223 --out testdata/recon/roux-200.jsonl
go run ./cmd/cube gen-solves --method roux --count 1000 --seed 1224 --out testdata/recon/roux-1000.jsonl
```

The repo has no Roux solver, so the generator has a small one for this purpose.
Both follow one convention: rotations and top turns that close a stage are
handed to the next step.

`testdata/recon/hard.jsonl` holds hand-built solves for the edges of the rule,
each with its answer and one line of why.

Results, counting a solve as right only if every step, start, end and skip
matches the solver's own. Merged solves have no true ends left to compare, so
there it means the same steps, the same pairs and the same OLL and PLL names.
F2L names are not part of the count; they are checked apart, below.

| Solves | Right |
| --- | --- |
| `cfop-2000.jsonl` | 2,000 of 2,000 |
| `roux-200.jsonl` | 200 of 200 |
| `roux-1000.jsonl`, a seed the rule was not written on | 1,000 of 1,000 |
| CFOP, seed 79, 2,000 solves not used while writing the rule | 2,000 |
| Roux, seed 79, 2,000 solves not used while writing the rule | 1,999 |
| `cfop-2000.jsonl` with cancelling turns merged | 1,953 of 2,000 |
| `roux-1000.jsonl` with cancelling turns merged | 939 of 1,000 |

- The Roux miss is a refusal, not a wrong name. CMLL and left-right were both
  skipped, which leaves only four separate moments.
- Of the 47 merged misses, 34 read two steps as one. All 34 say *may be more than
  one step*, and where a PLL was lost the caution names it. The other 13 keep the
  same steps but end one at another state: 12 have marks and so the caution for
  the whole solve, and one has neither. Of the 1,953 right ones, 694 have marks.
- On seed 79 merged, 1,932 of 2,000 CFOP solves are right. Of the 68 misses, 52
  read two steps as one: 47 say *may be more than one step* and 5 say *right
  unless*. The other 16 end a step elsewhere: 7 have the
  caution for the whole solve and 9 have nothing. 694 right ones have marks.
- Merged Roux is weaker. Of the 61 misses in `roux-1000.jsonl`, 10 are refused as
  `unread`, 6 differ with the whole-solve caution and 45 with a caution on a step
  only. Merging can also make another block look like the first one: whenever a
  block stood before the one named first, the first step says so. In the merged
  file that covers all 8 readings with the wrong first block; as written, 4 of
  the 1,000 solves get the warning by luck of the scramble.
- A caution is not a verdict. Of the 2,000 solves as written, 50 have a real skip
  or x-cross: 11 say *may be more than one step* and 39 say *right unless*.
- The engine confirms all 7,988 F2L names the reader gives. 1,890 of them differ
  from the name in the file. The reader names the case where the step starts;
  the file has the case the solver looked up after its set-up turns (`case_at`).
- All 2,200 generated solves, rewritten as if scrambled with white on top and green
  in front and then turned over with `x2`, read the same with that hold given,
  colours included. The test suite checks 200 of each file, and three of each in
  all 24 holds.
- 40 Kociemba solutions and 500 scrambles simply undone all come back `unread`.
  So do the 40 with their last turn left off. With two or three left off, 22 of
  the 40 have one block or cross named, always with the warning.
- One wrong turn put into 400 solves in three ways gives 1,167 unsolved ones.
  Where a step ended before the wrong turn (1,038), every such step is kept. In
  the other 129 no step is named. With two wrong turns, 251 of 252
  solves keep every step before the first one.

Step by step, `go test ./internal/recon/ -run TestGenerated -v` finds the true
start, end and case in all 13,988 steps of `cfop-2000.jsonl` and all 6,000 of
`roux-1000.jsonl`. Two notes on what "true" means there:

- The F2L record names the case the solver looked up *after* its set-up turns. It
  equals the reader's name for 6,098 of 7,988 pairs. The other 1,890 start as
  F2L-24 to F2L-41: the engine confirms that case at the start of the step, and
  the recorded case is among those the pair then reaches.
- The Roux record has no CMLL case. The test takes it from the engine, by which
  of OLL-21 to OLL-27 untwists the corners.

Noise: one to three places in each of 500 CFOP and 500 Roux solves got a turn and
its undoing (`X X'`), a pointless top turn (`U U'`) or two undone turns
(`X Y Y' X'`). Truth for these is the first turn at which the engine shows the
step's result, since noise can finish a step early. With each kind in all 1,000
solves (`RECON_NOISE=all`), every solve of every kind is read fully right. One
extra `U` never taken back leaves the cube unsolved:

- CFOP: the place is named, or the solve is said to stop one turn short, in 495
  of 500. No earlier step is lost. In 2 a later step has no caution of its own,
  though the reading as a whole says a turn may be missing.
- Roux: the place is named in 492 of 500, and 2 lose a step finished before the
  extra turn, with a caution naming the turn before it.

Every case named in these readings is on the cube at that moment, checked on the
engine with none of the reader's code.

Grip and spelling: each of the first 500 solves of `cfop-2000.jsonl` and of
`roux-1000.jsonl` was rewritten with one of the nine rotations at the start and,
four times in five, before each later step, every later turn respelled to suit,
and every wide turn written as the opposite face's turn and a rotation, in
either order (428 and 483 of the 500 had one). All 1,000 read the same: method,
steps and their ends, HTM, STM, cases and case names. So do the same solves with
cancelling turns merged first. Ends are compared by turn, and a rotation between
steps belongs to the next one.

The same holds on all 2,000 CFOP and 1,000 Roux solves with two other sets of
rotations, written out and merged: none of 12,000 readings differed.

A slice written as two face turns and a rotation (`M` as `R L' x'`) is not the
same: it has a new moment between its two turns, where a step can be seen to
end. That changed 0 of the 500 CFOP readings and 4 of the 500 Roux readings
(0 of 2,000 and 6 of 1,000 with all of them).

Mistyped turns: one character was changed in each of 1,000 solves. 294 were
refused, every one at the changed word and with its turn number; 600 read as
other turns, which no parser can know were not meant (the reader then warns that
the cube is not solved, if it is not); 106 read as the same turns. None crashed.

Exports: csTimer's own `detailTimeLine` and `exportCSV`, run under Node on the
fixtures' solves, write the same solve list as `cstimer.txt` and the same bytes
as `cstimer.csv`. 4,000 comments made of brackets, quotes, `;`, line ends and
numbered lines, written by that code, all came back exactly in both formats.

These solves are cleaner than a person's. They have no wrong turns and few
partial steps, so expect less on real solves. The hand-built file covers those
cases, but it is small and was written by the author of the rule.
