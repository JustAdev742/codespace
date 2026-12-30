# Flash management for the Strata storage tiers

The phone's storage is raw NAND behind the SoC's own controller: no UFS device with its own
firmware. That is what lets the weight carousel read flash by a fixed schedule
(`memory/strata-architecture.md`), and it means the job a UFS controller normally does falls to
this project. This directory is that job, written and tested: `strata_flash.c` (about 900 lines of
C) and a NAND simulator to test it against.

**Status: reference implementation, tested in simulation only.** No NAND device was involved. The
list of what a product still needs is at the end.

## What it does

| Function | How |
|---|---|
| User storage (Tier U) | Log-structured, page-mapped. Every write goes to the next free page; a map in RAM says where each logical page lives |
| Garbage collection | Picks the closed block with the fewest live pages, copies them to a separate cold frontier, erases the block |
| Wear levelling | Hot writes take the least-worn free block and cold copies the most-worn. When the least-worn block holding data lags the most-worn by more than a set number of cycles, its data is moved so the block rejoins the pool |
| Bad blocks | Factory marks are honoured. A block that fails a program has its data moved and is retired; a block that fails an erase is retired |
| Read disturb | Reads are counted per block; a block is rewritten at a threshold, or at once when the NAND reports a marginal read (the equivalent of Linux MTD's `-EUCLEAN`) |
| Power loss | Every state change is one page program; the newest copy of a page is the one with the highest sequence number. Mounting rebuilds the map from the flash and repeats any interrupted erase |
| Data integrity | A CRC over each page and its spare-area record; a page that fails it is reported lost, never returned. If a lost page has to be moved, a tombstone is written so that it stays lost instead of reverting to an older copy |
| Weight extents (Tier W) | Runs of whole blocks, written once, committed by one record, read in place by the carousel. `sf_extent_locate()` gives the physical pages for the carousel's track registers |
| Extent refresh | One block at a time: copy to a fresh block, then erase the old one. Needs one spare block, not a second copy of the model. If power fails in between, mounting keeps the newest complete copy |
| One pool | Both tiers take blocks from the same pool, so the weight blocks share in the wear instead of sitting at cycle 1 while user blocks wear out |

On-flash layout of a block: page 0 is a header with the block's erase count, written straight after
each erase. A user block ends in a summary page listing what its data pages hold, so mounting reads
two pages of a closed block instead of all of them. Extent records are ordinary logical pages just
above the user range, so they need no machinery of their own.

## Interface

`strata_flash.h`. Below it sits `sf_nand_ops` (read, program, erase, bad-block marks), which the
simulator implements here and the NAND controller driver would implement on the phone.

```c
sf_t *sf_mount(const sf_nand_ops *ops, const sf_config *cfg, int *err);   /* formats blank flash */
int   sf_write(sf_t *s, uint32_t lpn, const uint8_t *data);              /* durable on return */
int   sf_read (sf_t *s, uint32_t lpn, uint8_t *data);

int   sf_extent_create(sf_t *s, uint32_t id, uint32_t n_pages);           /* then write 0..n-1, commit */
int   sf_extent_locate(const sf_t *s, uint32_t id, uint32_t idx, uint32_t *blk, uint32_t *pg);
int   sf_extent_note_sweeps(sf_t *s, uint32_t id, uint32_t sweeps);       /* reads done by the carousel */
int   sf_extent_note_marginal(sf_t *s, uint32_t id, uint32_t idx);        /* carousel's scrub request */
bool  sf_extent_needs_refresh(const sf_t *s, uint32_t id);
int   sf_extent_refresh(sf_t *s, uint32_t id);                            /* locations change */
```

How it meets the hardware: the carousel's `CAR_TRACK_READS` counters feed
`sf_extent_note_sweeps`, its `CAR_SCRUB` bits feed `sf_extent_note_marginal`, and after a refresh
the driver reprograms `CAR_TRACK_BASE` from `sf_extent_locate` (`drivers/include/strata_regs.h`).
That glue is not written; the two sides are tested separately.

## Tests

```bash
make flash          # 5 seeds, sanitizers, 8 planted faults; about 7 minutes
make flash-quick    # 1 seed and sanitizers; about a minute (part of `make quick`)
```

`nand_sim.c` models erase-before-program, in-order programming, wear-out, random program
failures, read disturb with a marginal zone before failure, bad-block marks, and power loss during
a program (page torn, or written with the status lost) or an erase (every page independently keeps
its content, reads erased, or is torn). It counts any NAND rule the layer breaks; that count must
stay zero. `test_flash.c` keeps a shadow copy of everything acknowledged and checks the flash
against it.

Results of `verification/results/flash_ftl.json` (12 tests, all passing on 5 seeds and under
AddressSanitizer and UndefinedBehaviorSanitizer):

| Test | What it checks | Result |
|---|---|---|
| Basic | Write, overwrite, remount, read back | Mount reads 308 of the device's 2,048 pages |
| Garbage collection | 20 times the capacity in random overwrites | Data intact |
| Write amplification | NAND pages programmed per page written, after filling | 5.8 with 7 % spare blocks, 2.9 with 20 % |
| Wear levelling across tiers | A 20-block extent and cold user data that never change, while hot pages take 150,000 writes | Erase-count spread 8 with levelling, 131 without; 129 of the 403 levelling moves were extent blocks |
| Power-loss torture | Random work, power cut at a random program or erase, sometimes again during the remount | 2,359 cuts over 5 seeds: every acknowledged write present, the one in flight either old or new, every extent whole or absent, no block leaked |
| Power cut at every step | Extent refresh, create and delete, cut at each single NAND operation, 4 seeds each | 840 cut points: extent always whole or absent, block count exact |
| Bad blocks | 5 factory-bad blocks, random program failures, an extent written through them | 10 more blocks failed and were retired; data intact after remount |
| Wear-out | Blocks rated 60 cycles ± 20 %, written until the device refuses | Stops with "full" after using 93–98 % of the blocks' mean rated cycles; everything acknowledged still reads back |
| Read disturb, by count | 400,000 reads of 8 pages, blocks fail at 2,000 reads | 400 refreshes, no uncorrectable read |
| Read disturb, by status | The same with the count disabled, relying on the marginal-read status | 249 refreshes, no uncorrectable read |
| Extent read disturb | 1,500 sweeps of an extent (46,500 reads per block against a limit of 6,000), with remounts | 16 refreshes, no uncorrectable read |
| Silent corruption | One bit flipped in every page on the device | 300 of 300 reads reported lost, none returned as good |

**Do the tests have teeth?** `run_tests.py` rebuilds the library eight times with one fault planted
each time (`-DSF_MUTATE=n`) and requires the suite to fail:

| Planted fault | Caught by |
|---|---|
| Mount keeps the oldest copy of a page | 6 tests |
| Garbage collection drops every other live page | 9 tests |
| Mount accepts an incomplete copy of an extent block | Power-loss torture, power cut at every step |
| Blocks are never refreshed | Both read-disturb tests |
| Static wear levelling never runs | Wear-levelling test |
| The checksum is not checked | Silent-corruption test |
| A failed block is retired without moving its data | Bad-block test |
| Summaries written one entry out of step | 8 tests |

## What the results mean for the design

- The memory-tier model (`memory/model/tier_model.py`) computes the life of the weight tier as
  if wear were spread perfectly over every block of the shared device. In this simulation the
  layer came within 2–7 % of that (the wear-out test), and it does move weight blocks for wear.
  That supports the model's assumption; it does not replace a measurement on real NAND.
- Refreshing an extent programs each of its pages once: no amplification on the weight tier.
- User writes cost 2.9 to 5.8 NAND programs each at the spare-space settings tried, with plain
  greedy collection. They draw on the same cycle budget as the weight refreshes; the tier model
  does not yet include them.
- The read-disturb limit itself (how many reads a block of SLC-mode 3D NAND survives) is still
  the project's one unmeasured physical number. The layer takes it as a setting.

## What a product still needs

| Missing | Why it matters |
|---|---|
| A NAND controller driver under `sf_nand_ops`, with LDPC error correction and read retry | The simulator returns clean data or a failure; real NAND returns bit errors that grow with wear, reads and time |
| The map on flash, or checkpoints of it | The map is rebuilt in RAM at every mount; on a 256 GB device that is too slow and too much RAM |
| A mount that does not scan free blocks page by page | Done here for safety after an interrupted erase; a product would journal erases |
| TRIM, multiple streams, background collection, concurrency | Single-threaded and synchronous here |
| Persistent read counts for user blocks | Lost at power-off; after a mount each block is assumed half-way to the threshold, and the marginal-read status is the backstop |
| Retention scrubbing | Charge loss over months is not modelled |
| The Linux side | A block device over Tier U and the hand-off to the carousel driver |
| Geometry | Tested at 512-byte pages and 32 pages per block; real blocks have hundreds of 16 KB pages, and a block summary then needs more than one page |
| Real NAND | Everything above is behaviour against a model |
