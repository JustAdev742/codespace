// SPDX-License-Identifier: GPL-2.0
/*
 * strata_wp - Linux driver for the Strata weight-path prototype peripheral
 * (soc/rtl/strata_periph.v): weight carousel, Lamina engine and result memory behind one
 * register block with one interrupt.
 *
 * What it does is what the prototype firmware (soc/firmware/main.c) does, as a driver:
 * load activations, point the carousel at a layer's tracks, start a sweep, sleep until the
 * hardware says every result is stored, hand the results to user space, and report the
 * read-disturb counters that the flash layer needs (operating-system/flash). On hardware
 * built with the rev B ternary path it also runs ternary sweeps: packed base-3 weights,
 * FP16 group scales loaded into the scale stage's two banks, FP32 results. Where the
 * hardware has the row-block gate, a ternary sweep may hold more row blocks than there are
 * banks: the driver refills a bank each time the hardware says one has become free.
 *
 * The block is idle whenever a call returns. A sweep that does not finish in its time, or
 * whose caller is killed, is aborted (SYS_CTRL_ABORT); so is one that left error flags in
 * the scale stage, which only an abort clears. The driver also aborts once when it binds,
 * because the scale stage's bank order is state it cannot read and something may have used
 * the block before it. On hardware without the abort a stuck sweep stays stuck and later
 * calls get -EBUSY, as before.
 *
 * Tested against the RTL itself, not a model of it: drivers/run_driver_test.py runs this
 * module in Linux under QEMU with the peripheral's registers served by a Verilator build
 * of the RTL. It has not run on hardware; clocks, resets, power management and DMA for
 * activations are the product's and are not here.
 */
#include <linux/completion.h>
#include <linux/interrupt.h>
#include <linux/io.h>
#include <linux/iopoll.h>
#include <linux/miscdevice.h>
#include <linux/mod_devicetable.h>
#include <linux/module.h>
#include <linux/mutex.h>
#include <linux/platform_device.h>
#include <linux/slab.h>
#include <linux/uaccess.h>

#include "strata_regs.h"
#include "uapi/strata_wp.h"

#define WP_CAR 0x00000
#define WP_NPU 0x10000
#define WP_RES 0x20000
#define WP_SYS 0x30000
#define WP_DEFAULT_TIMEOUT_MS 2000
#define WP_ABORT_TIMEOUT_US  100000    /* the flash side takes in the pages already requested: a few read times */

struct strata_wp {
	struct device *dev;
	void __iomem *base;
	struct miscdevice misc;
	struct mutex lock;                 /* one operation at a time on the register block */
	struct completion sweep_done;
	struct completion bank_free;       /* ternary: a row block has left the scale stage */
	bool can_abort, can_refill;        /* SYS_CAPS2_ABORT, SYS_CAPS2_BLOCK_GATE */
	struct strata_wp_caps caps;
	struct strata_wp_layer layer;
	bool layer_set;
	u32 scale_bank;                    /* ternary: the bank the scale stage takes for the next row block */
	u32 valid_words;                   /* results of the last completed sweep */
	u64 sweeps, irqs, aborts;
};

static inline u32 wp_rd(struct strata_wp *wp, u32 off) { return readl(wp->base + off); }
static inline void wp_wr(struct strata_wp *wp, u32 off, u32 v) { writel(v, wp->base + off); }

static irqreturn_t strata_wp_irq(int irq, void *data)
{
	struct strata_wp *wp = data;
	u32 st = wp_rd(wp, WP_SYS + SYS_IRQ_STATUS) & wp_rd(wp, WP_SYS + SYS_IRQ_EN);

	if (!st)
		return IRQ_NONE;
	if (st & SYS_IRQ_BANK) {
		wp_wr(wp, WP_SYS + SYS_IRQ_STATUS, SYS_IRQ_BANK);
		complete(&wp->bank_free);
	}
	if (st & SYS_IRQ_SWEEP) {
		wp_wr(wp, WP_SYS + SYS_IRQ_STATUS, SYS_IRQ_SWEEP);
		wp->irqs++;
		complete(&wp->sweep_done);
	}
	return IRQ_HANDLED;
}

static int strata_wp_set_act(struct strata_wp *wp, const struct strata_wp_act *a)
{
	u32 max = wp->caps.act_chunks * 64, i;
	u8 *buf;

	if (a->lane >= wp->caps.lanes || !a->count || a->count > max)
		return -EINVAL;
	buf = kzalloc(round_up(a->count, 4), GFP_KERNEL);
	if (!buf)
		return -ENOMEM;
	if (copy_from_user(buf, u64_to_user_ptr(a->data), a->count)) {
		kfree(buf);
		return -EFAULT;
	}
	for (i = 0; i < a->count; i += 4) {
		wp_wr(wp, WP_NPU + NPU_ACT_ADDR, a->lane << 16 | (i / 64) << 8 | (i % 64) / 4);
		wp_wr(wp, WP_NPU + NPU_ACT_DATA, buf[i] | buf[i + 1] << 8 | buf[i + 2] << 16 | (u32)buf[i + 3] << 24);
	}
	kfree(buf);
	return 0;
}

static int strata_wp_set_layer(struct strata_wp *wp, const struct strata_wp_layer *l)
{
	if (!l->chunks || l->chunks > wp->caps.act_chunks || !l->blocks || !l->pages)
		return -EINVAL;
	if ((u64)l->blocks * wp->caps.rows * wp->caps.lanes > wp->caps.result_words)
		return -EINVAL;
	wp_wr(wp, WP_CAR + CAR_BUDGET, l->budget);
	wp->layer = *l;
	wp->layer_set = true;
	wp->valid_words = 0;
	return 0;
}

/* The carousel registers are shared with ternary sweeps, so every bit-plane sweep sets them. */
static void strata_wp_program_layer(struct strata_wp *wp)
{
	const struct strata_wp_layer *l = &wp->layer;
	u32 t;

	wp_wr(wp, WP_CAR + CAR_CHUNKS, l->chunks);
	wp_wr(wp, WP_CAR + CAR_BLOCKS, l->blocks);
	wp_wr(wp, WP_CAR + CAR_PAGES, l->pages);
	for (t = 0; t < wp->caps.tracks; t++)
		wp_wr(wp, WP_CAR + CAR_TRACK_BASE(t), l->track_base[t]);
}

/*
 * End whatever sweep is in the block and wait until the hardware says the abort is over. The
 * engine and the scale stage are reset with it, so the next row block takes bank 0 again.
 */
static int strata_wp_abort(struct strata_wp *wp)
{
	u32 st;
	int ret;

	wp_wr(wp, WP_SYS + SYS_IRQ_EN, 0);
	wp_wr(wp, WP_SYS + SYS_CTRL, SYS_CTRL_ABORT);
	ret = readl_poll_timeout(wp->base + WP_SYS + SYS_STATUS, st,
				 !(st & (SYS_STATUS_RUNNING | SYS_STATUS_ABORTING)), 20, WP_ABORT_TIMEOUT_US);
	wp->scale_bank = 0;
	wp->valid_words = 0;
	wp->aborts++;
	if (ret)
		dev_err(wp->dev, "abort did not finish (status %#x)\n", st);
	return ret;
}

/* Start the carousel. Returns the time by which the sweep must be over. */
static unsigned long strata_wp_start(struct strata_wp *wp, u32 timeout_ms, u32 irqs)
{
	reinit_completion(&wp->sweep_done);
	wp_wr(wp, WP_SYS + SYS_IRQ_STATUS, SYS_IRQ_SWEEP | SYS_IRQ_BANK);
	wp_wr(wp, WP_SYS + SYS_IRQ_EN, irqs);
	wp_wr(wp, WP_CAR + CAR_CTRL, CAR_CTRL_START);
	return jiffies + msecs_to_jiffies(timeout_ms ? timeout_ms : WP_DEFAULT_TIMEOUT_MS);
}

/* Sleep until `c` is completed, the deadline passes (-ETIMEDOUT) or the caller is killed. */
static int strata_wp_wait(struct completion *c, unsigned long deadline)
{
	long left = wait_for_completion_killable_timeout(c, time_before(jiffies, deadline) ? deadline - jiffies : 1);

	return left > 0 ? 0 : left ? left : -ETIMEDOUT;
}

/* Sleep until the hardware reports every result stored. A sweep given up on is aborted. */
static int strata_wp_finish(struct strata_wp *wp, unsigned long deadline, int ret)
{
	if (!ret)
		ret = strata_wp_wait(&wp->sweep_done, deadline);
	wp_wr(wp, WP_SYS + SYS_IRQ_EN, 0);
	if (!ret)
		return 0;
	if (ret == -ETIMEDOUT)
		dev_warn(wp->dev, "sweep timed out (status %#x, %u blocks stored)\n",
			 wp_rd(wp, WP_CAR + CAR_CTRL), wp_rd(wp, WP_NPU + NPU_RESULT_BLOCKS));
	if (wp->can_abort)
		strata_wp_abort(wp);
	return ret;
}

static int strata_wp_sweep(struct strata_wp *wp, struct strata_wp_sweep *s)
{
	u32 nmag = wp->caps.tracks - 1;
	int ret;

	if (!wp->layer_set)
		return -ENODATA;
	if (!s->planes || s->planes > nmag)
		return -EINVAL;
	if (wp_rd(wp, WP_SYS + SYS_STATUS) & (SYS_STATUS_RUNNING | SYS_STATUS_ABORTING))
		return -EBUSY;                         /* an earlier sweep never finished and could not be aborted */

	wp->valid_words = 0;
	if (wp->caps.flags & STRATA_WP_CAP_TERNARY)
		wp_wr(wp, WP_NPU + NPU_MODE, 0);                 /* bit-plane weights */
	strata_wp_program_layer(wp);
	wp_wr(wp, WP_NPU + NPU_TRUNC, nmag - s->planes);   /* keep the scale when low planes are skipped */
	wp_wr(wp, WP_NPU + NPU_RESULT_BLOCKS, 0);
	wp_wr(wp, WP_CAR + CAR_PLANES, s->planes);
	ret = strata_wp_finish(wp, strata_wp_start(wp, s->timeout_ms, SYS_IRQ_SWEEP), 0);
	if (ret)
		return ret;
	s->result_blocks = wp_rd(wp, WP_NPU + NPU_RESULT_BLOCKS);
	s->scrub_mask = wp_rd(wp, WP_CAR + CAR_SCRUB);
	s->plane_words = wp_rd(wp, WP_NPU + NPU_PLANE_WORDS);
	if (s->result_blocks != wp->layer.blocks)
		return -EIO;
	wp->valid_words = s->result_blocks * wp->caps.rows * wp->caps.lanes;
	wp->sweeps++;
	return 0;
}

/* Load one row block's scales ([row][group], FP16 bit patterns) into a bank and publish it. */
static void strata_wp_load_scales(struct strata_wp *wp, const u16 *sc, u32 groups, u32 bank)
{
	u32 rows = wp->caps.rows, words = DIV_ROUND_UP(rows * 16, 32), g, k, r, w;

	for (g = 0; g < groups; g++) {
		for (k = 0; k < words; k++) {           /* row r's scale in bits [16r +: 16] */
			r = 2 * k;
			w = sc[r * groups + g];
			if (r + 1 < rows)
				w |= (u32)sc[(r + 1) * groups + g] << 16;
			wp_wr(wp, WP_NPU + NPU_SCALE_DATA(k), w);
		}
		wp_wr(wp, WP_NPU + NPU_SCALE_CMD, NPU_SCALE_BANK(bank) | g);
	}
	wp_wr(wp, WP_NPU + NPU_SCALE_CMD, NPU_SCALE_PUBLISH | NPU_SCALE_BANK(bank));
}

/*
 * Sleep until scale bank `bank` is free: the row block that was using it has left the scale
 * stage. The completion is cleared before the look at the hardware, so a bank that becomes
 * free between the two is seen by one or the other.
 */
static int strata_wp_wait_bank(struct strata_wp *wp, u32 bank, unsigned long deadline)
{
	int ret;

	for (;;) {
		reinit_completion(&wp->bank_free);
		if (!(NPU_SCALE_BUSY(wp_rd(wp, WP_NPU + NPU_SCALE_STATUS)) & BIT(bank)))
			return 0;
		ret = strata_wp_wait(&wp->bank_free, deadline);
		if (ret)
			return ret;
	}
}

/*
 * A ternary sweep (rev B): packed base-3 weights from every track, unpacked into Lamina in
 * scale-group mode, each group's partial sums multiplied by its FP16 scale and the row rounded
 * once to FP32. The scale stage takes its two banks in turn, one per row block, across sweeps.
 * The first two row blocks' scales are loaded before the start. Where the hardware holds a
 * row block back until its bank has been published (SYS_CAPS2_BLOCK_GATE), later blocks'
 * scales follow while the sweep runs, each into the bank that the block two before it has
 * finished with; otherwise a sweep holds at most two row blocks.
 */
static int strata_wp_ternary_sweep(struct strata_wp *wp, struct strata_wp_ternary *t)
{
	u32 rows = wp->caps.rows, groups, bank, b, k;
	unsigned long deadline;
	u16 *sc;
	int ret = 0;

	if (!(wp->caps.flags & STRATA_WP_CAP_TERNARY))
		return -EOPNOTSUPP;
	if (!t->chunks || t->chunks > wp->caps.act_chunks || !t->group_chunks || t->group_chunks > 255 ||
	    t->chunks % t->group_chunks || !t->blocks || !t->beats || !t->pages)
		return -EINVAL;
	if (t->blocks > STRATA_WP_TERNARY_MAX_BLOCKS && !wp->can_refill)
		return -EINVAL;
	groups = t->chunks / t->group_chunks;
	if (groups > wp->caps.scale_groups || (u64)t->blocks * rows * wp->caps.lanes > wp->caps.result_words)
		return -EINVAL;
	if (wp_rd(wp, WP_SYS + SYS_STATUS) & (SYS_STATUS_RUNNING | SYS_STATUS_ABORTING))
		return -EBUSY;                         /* an earlier sweep never finished and could not be aborted */
	if (NPU_SCALE_BUSY(wp_rd(wp, WP_NPU + NPU_SCALE_STATUS)))
		return -EBUSY;                         /* a bank still waits for a block that never came */

	sc = memdup_array_user(u64_to_user_ptr(t->scales), t->blocks * rows * groups, sizeof(*sc));
	if (IS_ERR(sc))
		return PTR_ERR(sc);
	wp->valid_words = 0;
	wp_wr(wp, WP_NPU + NPU_TRUNC, 0);
	wp_wr(wp, WP_NPU + NPU_MODE, NPU_MODE_TERNARY);
	wp_wr(wp, WP_NPU + NPU_GROUP_CHUNKS, t->group_chunks);
	wp_wr(wp, WP_NPU + NPU_TRIT_CHUNKS, t->chunks);
	wp_wr(wp, WP_NPU + NPU_TRIT_BLOCKS, t->blocks);
	wp_wr(wp, WP_NPU + NPU_SCALE_NGROUPS, groups - 1);
	for (b = 0; b < min(t->blocks, 2u); b++)
		strata_wp_load_scales(wp, sc + b * rows * groups, groups, (wp->scale_bank + b) & 1);

	/* the packed stream is spread over every track and read as one carousel block */
	wp_wr(wp, WP_CAR + CAR_PLANES, wp->caps.tracks - 1);
	wp_wr(wp, WP_CAR + CAR_CHUNKS, t->beats);
	wp_wr(wp, WP_CAR + CAR_BLOCKS, 1);
	wp_wr(wp, WP_CAR + CAR_PAGES, t->pages);
	for (k = 0; k < wp->caps.tracks; k++)
		wp_wr(wp, WP_CAR + CAR_TRACK_BASE(k), t->track_base[k]);
	wp_wr(wp, WP_NPU + NPU_RESULT_BLOCKS, 0);
	deadline = strata_wp_start(wp, t->timeout_ms, t->blocks > 2 ? SYS_IRQ_SWEEP | SYS_IRQ_BANK : SYS_IRQ_SWEEP);
	for (b = 2; b < t->blocks && !ret; b++) {
		bank = (wp->scale_bank + b) & 1;        /* the one block b - 2 took */
		ret = strata_wp_wait_bank(wp, bank, deadline);
		if (!ret)
			strata_wp_load_scales(wp, sc + b * rows * groups, groups, bank);
	}
	kfree(sc);
	ret = strata_wp_finish(wp, deadline, ret);
	t->result_blocks = wp_rd(wp, WP_NPU + NPU_RESULT_BLOCKS);
	t->bad_bytes = wp_rd(wp, WP_NPU + NPU_TRIT_BAD_BYTES);
	t->scale_errors = NPU_SCALE_ERR(wp_rd(wp, WP_NPU + NPU_SCALE_STATUS));
	if (ret)
		return ret;
	wp->scale_bank = (wp->scale_bank + t->blocks) & 1;
	if (t->result_blocks != t->blocks || t->scale_errors) {
		if (wp->can_abort)
			strata_wp_abort(wp);           /* the error flags stay set until the scale stage is reset */
		return -EIO;
	}
	wp->valid_words = t->blocks * rows * wp->caps.lanes;
	wp->sweeps++;
	return 0;
}

static void strata_wp_scrub(struct strata_wp *wp, struct strata_wp_scrub *s)
{
	u32 t;

	s->pending_mask = wp_rd(wp, WP_CAR + CAR_SCRUB);
	for (t = 0; t < STRATA_WP_MAX_TRACKS; t++)
		s->reads[t] = t < wp->caps.tracks ? wp_rd(wp, WP_CAR + CAR_TRACK_READS(t)) : 0;
	if (s->ack_mask)
		wp_wr(wp, WP_CAR + CAR_SCRUB, s->ack_mask);
}

static long strata_wp_ioctl(struct file *file, unsigned int cmd, unsigned long arg)
{
	struct strata_wp *wp = container_of(file->private_data, struct strata_wp, misc);
	void __user *up = (void __user *)arg;
	union {
		struct strata_wp_act act;
		struct strata_wp_layer layer;
		struct strata_wp_sweep sweep;
		struct strata_wp_scrub scrub;
		struct strata_wp_ternary tern;
	} u;
	long ret = 0;

	if (_IOC_TYPE(cmd) != 'S' || _IOC_SIZE(cmd) > sizeof(u))
		return -ENOTTY;
	if (cmd == STRATA_WP_GET_CAPS)
		return copy_to_user(up, &wp->caps, sizeof(wp->caps)) ? -EFAULT : 0;
	if ((_IOC_DIR(cmd) & _IOC_WRITE) && copy_from_user(&u, up, _IOC_SIZE(cmd)))
		return -EFAULT;

	if (mutex_lock_killable(&wp->lock))
		return -EINTR;
	switch (cmd) {
	case STRATA_WP_SET_ACT:
		ret = strata_wp_set_act(wp, &u.act);
		break;
	case STRATA_WP_SET_LAYER:
		ret = strata_wp_set_layer(wp, &u.layer);
		break;
	case STRATA_WP_SWEEP:
		ret = strata_wp_sweep(wp, &u.sweep);
		break;
	case STRATA_WP_SCRUB:
		strata_wp_scrub(wp, &u.scrub);
		break;
	case STRATA_WP_TERNARY_SWEEP:
		ret = strata_wp_ternary_sweep(wp, &u.tern);
		break;
	default:
		ret = -ENOTTY;
	}
	mutex_unlock(&wp->lock);

	/* -EIO: the sweep ran and its outcome is wrong; the out fields say how */
	if ((!ret || ret == -EIO) && (_IOC_DIR(cmd) & _IOC_READ) && copy_to_user(up, &u, _IOC_SIZE(cmd)))
		ret = -EFAULT;
	return ret;
}

static ssize_t strata_wp_read(struct file *file, char __user *ubuf, size_t len, loff_t *pos)
{
	struct strata_wp *wp = container_of(file->private_data, struct strata_wp, misc);
	u32 first, n, i;
	__le32 *buf;
	ssize_t ret;

	if (*pos < 0 || (*pos & 3) || (len & 3))
		return -EINVAL;
	if (mutex_lock_killable(&wp->lock))
		return -EINTR;
	first = min_t(u64, *pos / 4, wp->valid_words);
	n = min_t(u64, len / 4, wp->valid_words - first);
	buf = n ? kmalloc_array(n, sizeof(*buf), GFP_KERNEL) : NULL;
	if (n && !buf) {
		mutex_unlock(&wp->lock);
		return -ENOMEM;
	}
	for (i = 0; i < n; i++)
		buf[i] = cpu_to_le32(wp_rd(wp, WP_RES + RESULT_WORD(first + i)));
	mutex_unlock(&wp->lock);

	ret = n * 4;
	if (n && copy_to_user(ubuf, buf, n * 4))
		ret = -EFAULT;
	else
		*pos += n * 4;
	kfree(buf);
	return ret;
}

static const struct file_operations strata_wp_fops = {
	.owner = THIS_MODULE,
	.unlocked_ioctl = strata_wp_ioctl,
	.read = strata_wp_read,
	.llseek = default_llseek,
};

static ssize_t stats_show(struct device *dev, struct device_attribute *attr, char *buf)
{
	struct strata_wp *wp = dev_get_drvdata(dev);

	return sysfs_emit(buf, "sweeps %llu\ninterrupts %llu\naborts %llu\n", wp->sweeps, wp->irqs, wp->aborts);
}
static DEVICE_ATTR_RO(stats);

static struct attribute *strata_wp_attrs[] = { &dev_attr_stats.attr, NULL };
ATTRIBUTE_GROUPS(strata_wp);

static int strata_wp_probe(struct platform_device *pdev)
{
	struct strata_wp *wp;
	u32 id, caps;
	int irq, ret;

	wp = devm_kzalloc(&pdev->dev, sizeof(*wp), GFP_KERNEL);
	if (!wp)
		return -ENOMEM;
	wp->dev = &pdev->dev;
	mutex_init(&wp->lock);
	init_completion(&wp->sweep_done);
	init_completion(&wp->bank_free);
	platform_set_drvdata(pdev, wp);

	wp->base = devm_platform_ioremap_resource(pdev, 0);
	if (IS_ERR(wp->base))
		return PTR_ERR(wp->base);

	id = wp_rd(wp, WP_SYS + SYS_ID);
	if (id != SYS_ID_VALUE)
		return dev_err_probe(&pdev->dev, -ENODEV, "unexpected id %#x\n", id);
	caps = wp_rd(wp, WP_SYS + SYS_CAPS);
	wp->caps.rows = SYS_CAPS_ROWS(caps);
	wp->caps.lanes = SYS_CAPS_LANES(caps);
	wp->caps.tracks = SYS_CAPS_TRACKS(caps);
	wp->caps.act_chunks = SYS_CAPS_ACT_CHUNKS(caps);
	wp->caps.result_words = 1u << SYS_CAPS_RES_AW(caps);
	if (!wp->caps.rows || !wp->caps.lanes || wp->caps.tracks < 2 || wp->caps.tracks > STRATA_WP_MAX_TRACKS)
		return dev_err_probe(&pdev->dev, -ENODEV, "unusable capabilities %#x\n", caps);
	caps = wp_rd(wp, WP_SYS + SYS_CAPS2);           /* reads 0 on hardware older than rev B */
	if (caps & SYS_CAPS2_TERNARY) {
		wp->caps.flags |= STRATA_WP_CAP_TERNARY;
		wp->caps.scale_groups = 1u << SYS_CAPS2_SCALE_NG_BITS(caps);
	}
	if (caps & SYS_CAPS2_ABORT) {
		wp->can_abort = true;
		wp->caps.flags |= STRATA_WP_CAP_ABORT;
	}
	if ((caps & SYS_CAPS2_TERNARY) && (caps & SYS_CAPS2_BLOCK_GATE)) {
		wp->can_refill = true;
		wp->caps.flags |= STRATA_WP_CAP_LONG_TERNARY;
	}

	wp_wr(wp, WP_SYS + SYS_IRQ_EN, 0);
	if (wp->can_abort) {                            /* a known state, whatever used the block before */
		ret = strata_wp_abort(wp);
		if (ret)
			return dev_err_probe(&pdev->dev, ret, "the hardware does not come back from an abort\n");
		wp->aborts = 0;
	}
	irq = platform_get_irq(pdev, 0);
	if (irq < 0)
		return irq;
	ret = devm_request_irq(&pdev->dev, irq, strata_wp_irq, 0, "strata-wp", wp);
	if (ret)
		return dev_err_probe(&pdev->dev, ret, "cannot claim the interrupt\n");

	wp->misc.minor = MISC_DYNAMIC_MINOR;
	wp->misc.name = "strata-wp";
	wp->misc.fops = &strata_wp_fops;
	wp->misc.parent = &pdev->dev;
	ret = misc_register(&wp->misc);
	if (ret)
		return ret;

	dev_info(&pdev->dev, "%u rows x %u lanes, %u tracks, %u activation chunks, %u result words%s%s%s\n",
		 wp->caps.rows, wp->caps.lanes, wp->caps.tracks, wp->caps.act_chunks, wp->caps.result_words,
		 wp->caps.flags & STRATA_WP_CAP_TERNARY ? ", ternary path" : "",
		 wp->can_refill ? ", scale banks refilled during a sweep" : "",
		 wp->can_abort ? ", abort" : "");
	return 0;
}

static void strata_wp_remove(struct platform_device *pdev)
{
	struct strata_wp *wp = platform_get_drvdata(pdev);

	wp_wr(wp, WP_SYS + SYS_IRQ_EN, 0);
	misc_deregister(&wp->misc);
}

static const struct of_device_id strata_wp_of_match[] = {
	{ .compatible = "strata,weight-path-proto" },
	{ }
};
MODULE_DEVICE_TABLE(of, strata_wp_of_match);

static struct platform_driver strata_wp_driver = {
	.probe = strata_wp_probe,
	.remove = strata_wp_remove,
	.driver = {
		.name = "strata-wp",
		.of_match_table = strata_wp_of_match,
		.dev_groups = strata_wp_groups,
	},
};
module_platform_driver(strata_wp_driver);

MODULE_DESCRIPTION("Strata weight-path prototype (carousel + Lamina engine)");
MODULE_LICENSE("GPL");
