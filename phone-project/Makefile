# Reproduce every check in this repository. Run from phone-project/.
#
#   make venv      once: Python environment (numpy, scipy, matplotlib, pyyaml, lz4, zstandard)
#   make quick     every check that needs no download (about ten minutes on 4 cores)
#   make help      list all targets
#
# System tools: verilator, iverilog, yosys, nextpnr-ecp5, ngspice, qemu-system-riscv64,
# gcc-riscv64-unknown-elf, device-tree-compiler, KiCad 9 (kicad-cli and the pcbnew Python module).
# Fetched, not vendored (pass the path): the Nangate 45 nm liberty file, the SmolLM2-135M GGUF
# model, and three Ubuntu riscv64 packages for the Linux boot test. make dts-check downloads the
# Linux 6.17 source tarball itself (150 MB, checked against kernel.org's SHA-256).

PY     := .venv/bin/python
SYSPY  := /usr/bin/python3
CADPY ?= python3
NANGATE     ?=
MODEL       ?=
KERNEL_DEB  ?=
BUSYBOX_DEB ?=
OPENSBI_DEB ?=
FREEROUTING ?=
FR_PASSES   ?= 2
FR_SECONDS  ?= 3600
GRID_SECONDS ?= 1500

.PHONY: help venv quick trit ternary-stats ramp scale fps droop silicon power-revb mech spec route tune route-plot autoroute driver flash flash-quick xiangshan-sim npu spc carousel soc fpga boot linux board impedance thermal power pdn tier cost dts dts-check drawing synth weights planes pages fpga-large fpga-large-ternary

help:
	@grep -E '^[a-z][a-z0-9-]*:.*##' $(MAKEFILE_LIST) | sed 's/:.*##/\t/'

venv: ## create .venv and install Python dependencies
	python3 -m venv .venv && .venv/bin/pip install -q -r requirements.txt

quick: npu ramp scale spc carousel trit soc flash-quick boot tier thermal power pdn droop silicon power-revb fps impedance cost dts ## all checks without downloads

npu: ## Lamina NPU: RTL against golden model, two simulators, mutation checks
	$(PY) npu/tb/run_tb.py
spc: ## page compressor RTL against golden model
	$(PY) memory/tb/run_tb.py
carousel: ## weight carousel RTL against behavioural flash
	$(PY) memory/tb/run_carousel_tb.py
ramp: ## rev B start-up current ramp for the weight stream, cycle-exact in two simulators
	$(PY) npu/tb/run_ramp_tb.py
scale: ## rev B FP16 group-scale stage after Lamina, against an exact golden model, two simulators, planted bugs
	$(PY) npu/tb/run_scale_tb.py
fps: ## SPECULATIVE game frame rates, scaled from published results of the same-width GPU (no GPU exists)
	$(PY) gpu/model/fps_model.py
droop: ## rev B supply droop for abrupt and ramped load steps, regulator lumped and with its control loop (ngspice)
	$(PY) power/pdn/droop_ramp.py
power-revb: ## battery life with rev B's SoC energy per operation (x0.75, derated N4P) and the ternary 8B model
	$(PY) power/power_model.py --soc-scale 0.75 --llm-model "8B ternary, base-3 (rev B)" --out power/results/power_revb.json
silicon: ## rev B process-node and GPU-width model under the sustained power cap
	$(PY) soc/model/silicon_revb.py
trit: ## rev B ternary path: base-3 bytes -> trit unpacker -> Lamina, real Ternary Bonsai weights, two simulators, planted bugs
	$(PY) memory/tb/run_trit_tb.py
ternary-stats: ## zero fraction, entropy and packing of real ternary models, by HTTP range requests (CACHE=new empty directory; about 300 MB)
	$(PY) -I memory/ternary/ternary_stats.py --cache $(CACHE)
soc: ## integrated prototype SoC running firmware in two simulators
	$(PY) soc/run_proto.py
fpga: ## place and route the prototype SoC (4 rows x 2 lanes, with the ternary path) for an ECP5-85F; about 25 minutes
	$(PY) soc/run_proto.py --rows 4 --lanes 2 --fpga --build build/soc_fpga --out verification/results/prototype_soc_fpga.json
fpga-large: ## the same for 8 rows x 2 lanes (the product's row count) without the ternary path, with nextpnr's faster router
	$(PY) soc/run_proto.py --rows 8 --lanes 2 --no-ternary --fpga --router router2 --build build/soc_fpga_8x2 --out verification/results/prototype_soc_fpga_8x2.json
fpga-large-ternary: ## 8 x 2 with the ternary path: records that it packs to 99% of the logic cells; place and route is stopped after 4 minutes
	$(PY) soc/run_proto.py --rows 8 --lanes 2 --fpga --router router2 --pnr-timeout 240 --build build/soc_fpga_8x2t --out verification/results/prototype_soc_fpga_8x2_ternary.json
xiangshan-sim: ## run firmware on the generated XiangShan core, with the weight path on its bus (needs XS_RTL=.../build/rtl; about 10 minutes)
	$(PY) cpu/sim/run_xs_sim.py --xs-rtl $(XS_RTL)

flash: ## flash-management layer against the NAND simulator: 5 seeds, sanitizers, 8 planted faults; about 7 minutes
	python3 operating-system/flash/run_tests.py

flash-quick: ## the flash-management tests once, with sanitizers, without the planted faults; about a minute
	python3 operating-system/flash/run_tests.py --seeds 1 --no-mutations --out build/flash_quick.json

driver: ## Linux driver against the RTL, in QEMU (needs LINUX=built kernel tree and QEMU=patched binary; see drivers/README.md)
	$(PY) drivers/run_driver_test.py --linux $(LINUX) --qemu $(QEMU)

mech: ## mechanical model: interference, envelope, heights, mass, STEP, pictures (needs CADPY=python with cadquery; see mechanical/README.md)
	$(SYSPY) mechanical/export_placement.py
	$(CADPY) -W ignore mechanical/build_cad.py

spec: ## tokens per weight sweep with tree-speculative decoding (needs DRAFT= and TARGET= GGUF files sharing a tokenizer, and llama-cpp-python in the venv; SPEC_FLAGS=--no-think for the Bonsai models)
	$(PY) npu/model/spec_tree.py --draft $(DRAFT) --target $(TARGET) $(SPEC_FLAGS) --out build/spec_tree.json

route: ## route the main board: plane vias, signals by gridroute.c, power planes, supply links, KiCad's DRC and count, NAND lane serpentines (needs a C compiler; about 45 minutes on four cores)
	$(SYSPY) motherboard/gen/route.py plan
	$(SYSPY) motherboard/gen/route.py grid --seconds $(GRID_SECONDS)
	$(SYSPY) motherboard/gen/route.py finish
	$(SYSPY) motherboard/gen/tune.py

tune: ## match the routed board's NAND byte lanes in delay with serpentines (make route runs it; a tuned board is left alone)
	$(SYSPY) motherboard/gen/tune.py

route-plot: ## draw the routed board's copper layers: motherboard/kicad/plots/routed-layers.png (needs kicad-cli, node with playwright, Pillow)
	$(SYSPY) motherboard/gen/plot_routed.py

autoroute: ## for comparison: the same board through Freerouting 2.1.0 (FREEROUTING=path/to/freerouting-2.1.0.jar; about 30 minutes)
	@test -n "$(FREEROUTING)" || { echo "pass FREEROUTING=/path/to/freerouting-2.1.0.jar"; exit 1; }
	$(SYSPY) motherboard/gen/route.py plan
	$(SYSPY) motherboard/gen/route.py export
	mkdir -p build/route/fr /tmp/freerouting
	cp motherboard/gen/freerouting.json /tmp/freerouting/freerouting.json
	javac -d build/route/fr -cp $(FREEROUTING) motherboard/gen/FrStop.java
	cd build/route && java -Xmx10g -Djava.awt.headless=true -Dfr.passes=$(FR_PASSES) -Dfr.seconds=$(FR_SECONDS) \
	  -cp fr:$(abspath $(FREEROUTING)) FrStop -de signals.dsn -do signals.ses -mt 1 -da
	$(SYSPY) motherboard/gen/route.py finish --from ses

boot: ## boot ROM: RFC 8554 vectors, signed boot and seven refusals in QEMU
	$(PY) firmware/tests/run_tests.py
linux: ## verified boot chain to Linux in QEMU (needs the three .deb paths)
	$(PY) firmware/tests/boot_linux.py --kernel-deb $(KERNEL_DEB) --busybox-deb $(BUSYBOX_DEB) --opensbi-deb $(OPENSBI_DEB)
board: ## regenerate the KiCad main board; ERC, DRC, parity, fault injection; export BOM
	$(SYSPY) motherboard/gen/check.py
	$(SYSPY) motherboard/gen/export_bom.py
impedance: ## 2-D field solver for the board stack-up
	$(PY) motherboard/si/impedance.py
thermal: ## skin-temperature model
	$(PY) thermal/thermal_sim.py
power: ## battery-life model
	$(PY) power/power_model.py
pdn: ## core-rail impedance in ngspice
	$(PY) power/pdn/pdn_sim.py
tier: ## memory-tier model (bandwidth, energy, endurance, cost)
	$(PY) memory/model/tier_model.py
cost: ## manufacturing cost model; writes manufacturing/cost-breakdown.md
	$(PY) manufacturing/cost_model.py
drawing: ## layout drawing of the phone from the design dimensions (SVG)
	$(PY) documentation/figures/layout_drawing.py
dts: ## compile the device tree
	mkdir -p build && dtc -I dts -O dtb -o build/strata-one.dtb operating-system/strata-one.dts
dts-check: ## device tree and bindings against Linux 6.17's binding schemas (downloads the kernel source once)
	$(PY) operating-system/check_dt_schema.py
synth: ## gate counts with Yosys (needs NANGATE=path/to/NangateOpenCellLibrary_typical.lib)
	$(PY) verification/synth.py --liberty $(NANGATE)
weights: ## weight statistics of a real model (needs MODEL=path/to/model.gguf)
	$(PY) memory/model/weight_stats.py $(MODEL) --out verification/results/weight_stats.json
planes: ## bit-plane sensitivity of a real model (needs MODEL=...); about 15 minutes
	$(PY) memory/model/plane_sensitivity.py $(MODEL) --out verification/results/plane_sensitivity.json
pages: ## collect real memory pages and measure compression ratios
	$(PY) memory/model/collect_pages.py --out verification/results/page_compression.json
