# Cube: the UX pass

**For:** a cuber who has a scramble and wants to know if there was a better way.
**Wrong:** the site can already show most of that, but hides it. There is no box for a scramble where you arrive, the CFOP answer sits 1,527 px down the Explorer, and names and counts change from page to page.
**Build:** paste a scramble, get named CFOP steps on one screen (a.3). Show a better way where there is one (a.4). Then one name per case, one turn count, fewer doors (a.5).
**Keep:** the route playback, the fast lookup, the case pages. The front page barely changes.

Measured on main (ed65fb2). The public site is older (`version.json` says `0ab69b146ee8b358`, this build `38529b46a1da8171`). There is no visitor data, so every line about what visitors do or want is a guess.

## Today

Sizes are at 1440×900. "Controls" counts visible links, buttons, fields and disclosures; in brackets, without the header and footer. "Words" is the page's visible text split on spaces. Screenshots of each page at both sizes are in [`evidence/ux/`](../evidence/ux/); controls by label are in [`inventory.json`](../evidence/ux/inventory.json).

| Page | Height | Height, 390 wide | Controls | Words | What it is for | Who arrives (guess) |
| --- | --- | --- | --- | --- | --- | --- |
| `index` | 5,927 | 13,754 | 135 (126) | 1,767 | Every algorithm, with search | guess: looking up one case |
| `index-F2L` | 2,251 | 5,101 | 60 (51) | 649 | The 41 F2L cases | guess: learning F2L |
| `index-PLL` | 1,189 | 2,782 | 37 (28) | 374 | The 21 PLL cases | guess: looking up a PLL |
| `index-OLL` | 3,103 | 6,817 | 73 (64) | 826 | The 57 OLL cases | guess: looking up an OLL |
| `index-finder` | 1,293 | 2,311 | 56 (47) | 128 | Find a case by its stickers | guess: has a case, no name for it |
| `practice` | 900 | 844 | 16 (7) | 68 | Timed drill on random cases | guess: returning learner |
| `index-learn` | 2,374 | 3,155 | 29 (20) | 429 | The beginner's route through the site | guess: new cuber |
| `case-F2L-27` | 900 | 1,229 | 37 (28) | 130 | Ways to solve one F2L pair | guess: from a list or a solve step |
| `case-PLL-T` | 900 | 1,257 | 40 (31) | 135 | Ways to solve one PLL | guess: from a list or a search engine |
| `case-OLL-27` | 900 | 1,141 | 33 (24) | 98 | Ways to solve one OLL | guess: from a list or a solve step |
| `solver` | 3,395 | 4,638 | 53 (44) | 594 | Demo, scramble-and-solve, method lessons, CLI notes | guess: wants a cube solved |
| `comparison` | 3,814 | 5,077 | 57 (48) | 669 | The same page after "Compare methods" | guess: curious about methods |
| `explorer` | 2,488 | 3,619 | 116 (110) | 430 | Turn, paint, solve or search any cube | guess: tinkerer; anyone with their own scramble |
| `explorer-cfop` | 3,529 | 4,801 | 215 (209) | 845 | The Explorer showing a CFOP solve | guess: the cuber with a scramble |
| `editor` | 1,124 | 2,216 | 74 (65) | 334 | Gray out pieces, list routes | guess: designing or hunting algorithms |
| `editor-playing` | 1,726 | 2,712 | 75 (66) | 365 | A route playing on a flat cube | guess: same visitor |

## Visitors

Times are the site's own, from a scripted run (`web/test/ux-paths.mjs`, median of 3, host load 53 to 73; seconds move with load, so compare action counts). Reading and hunting are not timed. An "action" is a click, a paste or a menu pick after the page is opened.

### 1. The experienced cuber with a scramble

- **From** (guess): a solve they just did, with a timer app that shows the scramble.
- **First ten seconds** (guess): paste it, see a good solve in steps they know, find where they lost turns.
- **Today:** 7 actions, 43.5 s. Front page, paste into search: "No case matches. Try a shorter name, or a number from 1 to 57." Try Solver: it has no text box. Open the Explorer, paste into "Play an algorithm" (on the first screen, right column), press Play, watch the scramble animate, change the method menu from Kociemba to CFOP, press Solve.
- **Knowing the way already:** 5 actions, 43 s.
- **Waste:** two dead ends; a forced animation; the wrong default method; the answer 1,527 px down, below the fold. And it shows one way per step, never a better one.

The answer has seven steps, each case linked to its page. My guess is that it is the best thing here for this visitor, once it merges its turns (below).

### 2. The cuber looking up one algorithm

- **From** (guess): a search engine or a bookmark, mid-practice, often on a phone.
- **First ten seconds** (guess): see the moves.
- **Today:** T perm is on the first screen with no action; 1 click plays it (3.6 s for load and click). Sune by name: 2 actions, 4.8 s.
- **Waste:** little on a desktop. Only a desktop window was measured; on the phone screenshot T perm is below the first screen. Measured 12/21 against the public sites (an older build): 264 ms to an algorithm here, 487 ms at J Perm.

### 3. The person who wants to solve a cube once

- **From** (guess): a search for "how to solve a Rubik's cube", with a mixed cube in hand.
- **First ten seconds** (guess): be told what to do with *their* cube.
- **Today:** 3 clicks, 11.8 s: footer "Learn to solve", "Start the guided solve", "Start from a scramble".
- **Waste:** the lesson starts 1,443 px down a page that opens on a different cube, and moves to 1,632 px as the demo above it plays. It solves the site's scramble, not theirs. The page shows 7 stages; a lesson has 12 to 16, with other names, depending on the scramble. To use their own cube they must paint it into the Explorer, whose "Solve & Learn" tab then gives Beginner hints.

The measured paths (`evidence/ux/paths.json` has each step):

| Path | Actions | Seconds |
| --- | --- | --- |
| `cuber-first-visit` | 7 | 43.5 |
| `cuber-knows-explorer` | 5 | 43 |
| `lookup-on-screen` | 1 | 3.6 |
| `lookup-by-name` | 2 | 4.8 |
| `solve-once` | 3 | 11.8 |

Keep this path working on the Solve page, but don't design around it. People who come for a 20×20 or a hypercube stay in the Explorer (guess: they are few).

## Consistency

Twenty fixed scrambles (`web/test/ux-consistency.mjs`; full results in [`consistency.json`](../evidence/ux/consistency.json)). All 20 went through the engine twice, and through the Explorer with each of its three methods. The Solver page was read with scramble 1 only.

**It isn't changing answers.** Every method and the lesson gave the same moves both times, 20 of 20. What differs is names and counts.

| Method | Turns | Steps shown |
| --- | --- | --- |
| Kociemba | 19 to 20 | none |
| CFOP | 55 to 76 | 7, short names, cases linked |
| Beginner | 107 to 197 | 12 to 16, long sentences |

Every inconsistency found, by scramble number (listed in the script; number 1 is `R2 B' D U B U' B2 D2 U2 R D' R2 L2 F B U' B2 L2 B D2 U2 B R2 F2 B`):

| Id | What you see | Scrambles |
| --- | --- | --- |
| `two-counts` | One solve, two counts on one screen: "61 moves" above, "60 turns · 1 grips" below (CFOP, scramble 1). Beginner: "201 moves" and "175 turns · 26 grips". Beginner on all 20, CFOP on 12 (1, 4, 6, 7, 8, 10, 11, 12, 15, 17, 18, 20), Kociemba never | all 20 |
| `beginner-two-answers` | Beginner gives two solutions for one cube: 201 moves from Solve, 196 from the lesson (scramble 1). Both cancel neighbouring turns, but Solve only within a step and the lesson also across steps; that accounts for all 20 | all 20 |
| `beginner-step-counts` | The same step has different turn counts on Solve and in the lesson (25 and 27 for one corner, scramble 1) | all 20 |
| `beginner-step-list` | The list of Beginner steps changes with the scramble (12 different lists) | all 20 |
| `beginner-two-namings` | The Solver page names 7 stages ("White cross"); a solve names 12 to 16 others ("Place the white-blue edge") | 1 |
| `kociemba-no-steps` | Kociemba shows no steps at all | all 20 |
| `compare-without-cfop` | "Compare methods" leaves out CFOP | 1 |
| `names-f2l` | An F2L step is "Corner & Edge in Top #3"; its page is "F2L 7, Matching colors". The number matches, the name never does | all 20 |
| `names-oll` | "OLL 7 combination" on the step, "OLL 7, Wide Sune" on the page | 4, 6, 9, 11, 12, 15, 19 |
| `names-pll` | "PLL Ra combination" on the step, "Ra perm" on the page | 11 |
| `names-combination` | "combination" is used as if it were a name | 4, 6, 9, 11, 12, 15, 19 |
| `unmerged-turns` | A CFOP step prints turns a cuber would merge, such as `U' U'` or `U2 U'`: 40 steps, 1 to 5 extra turns in a solve | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19 |
| `turns-written-differently` | A step does what a way on its page does, written with another grip or wide turns: 35 of 120 steps with a named case | 1, 2, 4, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 20 |
| `turns-not-on-short-list` | No way on the case page's short list does what the step does: 4 of 120. All 120 are somewhere on their page | 4, 6, 11, 12 |

The Editor uses the step's names, "combination" included.

### The one-algorithm finish

The strongest new way the site has and never shows. With white on top and green in front, the hold this page recommends, one published way finishes the whole last layer for 15 of 20. On those 15, counting lining-up turns and merging neighbouring turns, OLL then PLL took 23.8 turns, the easiest one-algorithm way 13.8 and the shortest 12.7. One of the 15 (scramble 2) has a way on a case page's short list. In the site's own hold, yellow on top and blue in front, it is 12 of 20 (22.8, 14.2 and 13.2 turns), none on a short list.

What that does not mean:

- It is not a method to learn. An unreviewed count (12/21 study, rerun on this build) has published ways finishing 64.7% of random last layers, across 2,536 cases. My guess is that nobody recognizes that many mid-solve. It is something to tell a cuber afterwards.
- Most of these ways are computer-found and some are awkward. Say so, and let the cuber reject one.
- It isn't always fewer turns. In the site's hold, scramble 3's easiest way takes 17 turns against 12 for two looks.

## Keep

Bryan: "preserve what is valuable, not just strip features".

- **The route playback.** Bryan: "I love this." It lives in `case.html` (menu name "Editor"), with `masked-editor.js` and `masked-routes.js`, not in `explorer.html`. Press "Three-corner cycle", then Play on a route. Why it works (guess): a flat cube shows every sticker at once, it is one thing on screen, and it starts at once. It becomes the player on the Solve page and the case pages.
- **264 ms to an algorithm**, against J Perm's 487. Why: speed is what a lookup visitor comes for (guess). Nothing in a.3 to a.5 may add weight to the front page.
- **Case pages:** several ways per case, each checked, easiest first, with "My way" and "I know this one". Why: solve steps point at them.
- **Links from solve steps to case pages**, and F2L pages that know which slot. Why: they turn a solve into something to learn from.
- **Practice** and **Find by stickers.** Why: they cover the case you can't yet do, and the case you can't name.
- **"Follow with my cube"**, including recovery from a wrong turn. Why: it follows a solve on the cube in your hand. It moves to the Solve page.
- **The guided Beginner solve.** Why: it is the whole of the third visitor's path. It moves to the Solve page.
- **Saved and shared links.** Why: breaking one loses someone's cube.
- **The "Live practice" cube** (`cube-view.js`). Why: the brief records that you prefer it to the Explorer's 3D drawing. Use it wherever a 3D cube is wanted.

## Change

| What | To | Why |
| --- | --- | --- |
| Front search | It recognizes a scramble and offers to solve it | Today it answers "No case matches" |
| Solving your scramble | One Solve page; CFOP first; steps on the first screen; no animation to sit through | 7 actions and 1,527 px today |
| The hold | Say it on the Solve page. A pasted scramble is taken as white top, green front, with one control for yellow top, blue front | Competition scrambles use white and green; the site assumes yellow and blue, so the picture can't match such a cuber's cube (that visitors scramble that way is a guess) |
| Case names | One per case, the algorithm page's ("Ab perm", "OLL 7") | See Consistency |
| Turn counts | Face turns everywhere; grip changes named separately | One CFOP solve reads "61 moves" in one spot and "60 turns · 1 grips" in another |
| Beginner | One solution per cube and one set of 7 step names, on the Solve page's "Beginner, step by step" | Two solutions and two namings today |
| Method steps | Merge neighbouring turns, and write each step as its case page does | `U' U'` is two turns where one does; a cuber who follows the link sees other notation (guess: it confuses) |
| Player | The flat route playback, plus Pause and Back; write `y'`, not `y y y` | Today only Stop |
| Run results | Lead with turns, not "Compute 1377 ms" | Compute time is about the program, not the solve |
| Menu | Algorithms · Solve · Practice, with Explorer and Editor in the footer | "Solver", "Explorer" and "Editor" don't say which to open (guess) |

## Cut

| Cut | Why | Where its function goes |
| --- | --- | --- |
| The Solver page's black demo panel and self-playing demo, with "Replay demo" | It is a second cube on the page, plays unasked, and grows the page as you watch | The Solve page |
| The demo's size menu, Scramble, Solve and turning faces by hand | A second Explorer | Explorer has all of them |
| Its Before and After, solution slider, "Run details" and "Save session" | They serve the demo's solve | Explorer has them for a solve |
| The guided solve ("Start from a scramble", stages, "Next stage") | Its page goes; the lesson stays | The Solve page, as Beginner, step by step: on the pasted cube, with "Give me a scramble" for someone without one. The engine already takes any 3×3. Someone holding a mixed cube with no scramble still paints it in the Explorer |
| "Move notation" and its animated letters | The Learn page already explains notation | The text is in the Learn page's "How moves are written"; the animated letters move there, loaded only when opened |
| Beginner, CFOP and Roux practice cases, "Reset case" | A second Practice page | Practice, which gains Beginner and Roux sets |
| "New six-edge scramble" (Roux) | The same | Practice, in the Roux sets |
| The lesson's "Speed", "Show net", "Center view", play and step buttons | A second player | The player on the Solve page, and the Explorer's |
| "Compare methods" and its "Use result" buttons | Offers Kociemba and Beginner, not CFOP | Solve page: CFOP steps, the computer's shortest count on one line and "Beginner, step by step" in a method switch |
| "How solving works" | Explains the program; a cuber wants their solve (guess) | `README.md` "Status" already covers it |
| "Use Cube in the terminal or Go" (install, CLI, run locally) and the link down to it | For people who want the code, not a solve (guess) | `README.md` "Quick Start", "Interactive Website" and "Repository-internal Go example" |
| "View repository" | Repeats the footer | Every footer has "Source repository" |
| "Historical native CLI timings" | One scramble per size, on one machine | Not in the README; move the table to `docs/solvers.md` |
| "Try an experiment" (3 links) | Repeats the Explorer's size menu | Explorer |
| "20 × 20", "4D hypercube" and "Open current cube" links | They lead away from the cube being solved | Explorer, linked from the footer |
| `solver.html` itself | Nothing is left on it | Its address redirects to Solve and keeps the part after `#`. Shared and saved links are `solver.html#…` and go where they go today: any size or hypercube to the Explorer, `#walkthrough` to the lesson |

The Explorer and the Editor stay as they are, off the main menu.

## The flow

For visitor 1, sketched with one real solve.

1. **Paste the scramble into the front page box.** It is recognized as a scramble. White top, green front is assumed, one click changes it. Enter. ![paste](../evidence/ux/flow-1-paste.png)
2. **The Solve page opens** with the cube as you should now hold it and the CFOP solve in seven named steps, on one screen. Nothing animates until asked. A switch gives "Beginner, step by step". ![solve](../evidence/ux/flow-2-solve.png)
3. **Pick a step.** It plays like the route playback, beside the other ways to do it, easiest first. ![step](../evidence/ux/flow-3-step.png)
4. **At the last layer**, offer one algorithm only when it takes fewer turns than OLL then PLL, both merged: "One algorithm finishes this", with both counts. If one on a case page's short list does it, show that first, marked as one to learn; otherwise the easiest by the site's hand-effort score. Else nothing appears. ![finish](../evidence/ux/flow-4-finish.png)
5. **Keep it:** "Use this" (then "My way") or "Practice this case", both already on the case pages.

## What to build

`ux-paths.mjs` and `ux-consistency.mjs` drive `solver.html`, the Explorer's menu link and today's case names, so each stage updates both scripts for the pages it changes. This pass's JSON stays as the "before".

**a.3, the Solve page.** Front box takes a scramble; turns are merged; one screen with hold, cube, CFOP steps, player, Follow with my cube and "Beginner, step by step"; `solver.html` redirects, keeping the part after `#`.
*Done when* both scripts run to the end; paste and Enter reach seven named steps on the first screen (1440×900), neither wait longer than opening the front page; old links to a 3×3, a 20×20 and a hypercube each open their cube; and "Start the guided solve" (today `solver.html#walkthrough`) opens the Beginner lesson.

**a.4, new ways to solve.** The one-algorithm last layer; other ways per step, easiest first; then "paste your own solve", with better ways step by step. That last part needs track c's solve reader (`cube recon`), which is not on main.
*Done when* `ux-consistency.mjs`, extended to read the finish line, finds it on exactly the scrambles where a published way finishes in fewer turns than two looks, and every sequence shown solves the cube.

**a.5, the rest of the site.** One name per case, one turn count, one Beginner answer, three menu items, the cuts above.
*Done when* `ux-consistency.mjs` reports no findings for names, counts, turns or Beginner, and a scripted walk through the Cut table reaches every function where it says.
