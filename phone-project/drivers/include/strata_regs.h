/* SPDX-License-Identifier: (GPL-2.0 OR MIT) */
/*
 * Register map of the Strata weight tier (carousel) and the Lamina NPU.
 *
 * One definition shared by the RTL prototype's firmware (soc/firmware/main.c, exercised in
 * simulation by soc/run_proto.py) and by the kernel driver that is still to be written
 * (operating-system/README.md). The RTL that implements it is soc/rtl/strata_proto_soc.v,
 * memory/rtl/strata_carousel.v and npu/rtl/lamina_gemv.sv. Offsets are from each block's base;
 * all registers are 32 bits, little-endian.
 */
#ifndef STRATA_REGS_H
#define STRATA_REGS_H

/* ---- carousel: schedule-driven reader of bit-plane weight tracks in flash */
#define CAR_CTRL            0x00    /* W: bit 0 starts a sweep.  R: status */
#define   CAR_CTRL_START        (1u << 0)
#define   CAR_STAT_BUSY         (1u << 0)
#define   CAR_STAT_DONE         (1u << 1)   /* sticky until the next start */
#define CAR_PLANES          0x04    /* magnitude planes to stream this sweep (1..NMAG); lower planes are never read */
#define CAR_CHUNKS          0x08    /* 64-column chunks per weight row */
#define CAR_BLOCKS          0x0C    /* row blocks in the layer */
#define CAR_PAGES           0x10    /* flash pages per track for this layer */
#define CAR_BUDGET          0x14    /* page reads allowed per track before a scrub is requested */
#define CAR_SCRUB           0x18    /* R: one bit per track whose read count passed the budget.  W1C, also clears that track's counter */
#define CAR_TRACK_BASE(t)   (0x20 + 4 * (t))   /* first flash page of track t; track 0 is the sign plane, then magnitude planes MSB first */
#define CAR_TRACK_READS(t)  (0x40 + 4 * (t))   /* R: page reads of track t since its last scrub */

/* ---- Lamina: bit-plane matrix-vector engine */
#define NPU_TRUNC           0x00    /* left shift applied to magnitudes when low planes are skipped (NMAG - planes) */
#define NPU_ACT_ADDR        0x04    /* activation write pointer: lane[23:16], chunk[15:8], word[3:0] (4 activations per word) */
#define NPU_ACT_DATA        0x08    /* W: four signed 8-bit activations at the pointer */
#define NPU_PLANE_WORDS     0x0C    /* R: plane word-sets consumed since reset (diagnostic) */
#define NPU_RESULT_BLOCKS   0x10    /* R: row blocks whose results are captured.  W: any value restarts capture */

/* ---- result memory of the prototype: signed 32-bit dot products, index = (block * rows + row) * lanes + lane */
#define RESULT_WORD(i)      (4 * (i))

#endif
