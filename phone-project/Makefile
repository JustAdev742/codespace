# Reproduce every check in this repository. Run from phone-project/.
#
#   make venv      once: Python environment (requirements.txt; make venv-locked for the verified versions)
#   make quick     every check that needs no download
#   make fetch     the downloaded inputs of the optional checks, each checked against a pinned
#                  SHA-256, into build/fetch/ (make fetch-list shows what, make fetch-check asks
#                  the servers whether the pinned files are still there)
#   make help      list all targets
#
# System tools and the order to install them in: README.md, "Run it in software".
# The optional checks find their downloaded inputs in build/fetch/ by default; each variable
# below can point elsewhere instead (make linux KERNEL_DEB=/path/to/file.deb ...).
# make dts-check fetches the Linux 6.17 source itself (150 MB, through verification/fetch.py, like make driver-deps).

PY     := .venv/bin/python
SYSPY  := /usr/bin/python3
CADPY ?= python3
NANGATE     ?= build/fetch/NangateOpenCellLibrary_typical.lib
MODEL       ?= build/fetch/smollm2-135m-f16.gguf
KERNEL_DEB  ?= build/fetch/linux-image-6.17.0-38-generic_6.17.0-38.38.1~24.04.1_riscv64.deb
BUSYBOX_DEB ?= build/fetch/busybox-static_1.36.1-6ubuntu3.1_riscv64.deb
OPENSBI_DEB ?= build/fetch/opensbi_1.7-1~24.04.1_all.deb
LINUX       ?= build/src/linux-6.17
QEMU        ?= build/src/qemu-9.2.0/build/qemu-system-riscv64
DRAFT       ?= build/fetch/Ternary-Bonsai-1.7B-Q2_0_g64.gguf
TARGET      ?= build/fetch/Ternary-Bonsai-8B-Q2_0_g64.gguf
SPEC_FLAGS  ?= --no-think --no-bos
WHAT        ?= linux synth model
XS_COMMIT   := f2145ad6dd8cd2568711123c28ea5859ef1a60f6
XS_HOME     ?= build/src/XiangShan
XS_RTL      ?= $(XS_HOME)/build/rtl
FREEROUTING ?= build/fetch/freerouting-2.1.0.jar
FR_PASSES   ?= 2
FR_SECONDS  ?= 3600
GRID_SECONDS ?= 1500
ROUTE_FIRST ?= lanes         # nets the board router routes first, alone: lanes, nand or nand+serial (route.py)
ROUTE_THEN ?= none           # nets routed alone after them: none or serial

# $(call need,FILE,HINT): stop with a hint when an input is missing
need = @test -e "$(1)" || { echo "missing: $(1)"; echo "  $(2)"; exit 2; }

.PHONY: ir-drop whole-model help venv venv-locked fetch fetch-list fetch-check driver-deps xiangshan-rtl quick trit ternary-stats ramp scale fps regulators droop silicon power-revb mech spec route tune route-plot autoroute driver flash flash-quick xiangshan-sim npu spc carousel soc fpga boot linux board impedance thermal power pdn tier cost dts dts-check drawing synth weights planes pages fpga-large fpga-large-ternary

help:
	@grep -E '^[a-z][a-z0-9-]*:.*##' $(MAKEFILE_LIST) | sed 's/:.*##/\t/'

venv: ## create .venv and install Python dependencies (newest versions)
	python3 -m venv .venv && .venv/bin/pip install -q -r requirements.txt
venv-locked: ## the same with the exact versions the checks were last verified with (requirements.lock)
	python3 -m venv .venv && .venv/bin/pip install -q -r requirements.lock

quick: npu ramp scale spc carousel trit soc flash-quick boot tier thermal power pdn regulators droop silicon power-revb fps impedance cost dts ## all checks without downloads (about 35 minutes on 4 cores)
	@echo "make quick: every step passed. git status lists the result files it rewrote; git diff shows what changed."

fetch: ## download inputs of the optional checks into build/fetch/, each checked against a pinned SHA-256 (WHAT= groups or items; default: linux synth model, 0.3 GB)
	$(SYSPY) verification/fetch.py $(WHAT)
fetch-list: ## what make fetch can download: groups, items, sizes, the targets that use each
	$(SYSPY) verification/fetch.py --list
fetch-check: ## ask each server whether the pinned files are still there and unchanged, without downloading
	$(SYSPY) verification/fetch.py --check
driver-deps: ## fetch Linux 6.17 and QEMU 9.2.0 and build them for make driver (about 3 minutes on 4 cores, after a 289 MB download)
	$(SYSPY) verification/fetch.py driver
	mkdir -p build/src
	test -d build/src/linux-6.17 || tar -C build/src -xf build/fetch/linux-6.17.tar.xz
	test -d build/src/qemu-9.2.0 || tar -C build/src -xf build/fetch/qemu-9.2.0.tar.xz
	bash drivers/cosim/build_kernel.sh $(abspath build/src/linux-6.17)
	bash drivers/cosim/build_qemu.sh $(abspath build/src/qemu-9.2.0)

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
regulators: ## the five core-rail regulators sized by the TPS6287x datasheet's procedure, with its worked example as the check
	$(PY) power/pdn/tps6287x_design.py
droop: ## supply droop for abrupt and ramped load steps, regulator lumped and as the board's part with its control loop (ngspice)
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
fpga-large-ternary: ## 8 x 2 with the ternary path (router2): 76% of the logic cells, 26.6 MHz on the last run; about 20 minutes
	$(PY) soc/run_proto.py --rows 8 --lanes 2 --fpga --router router2 --build build/soc_fpga_8x2t --out verification/results/prototype_soc_fpga_8x2_ternary.json
xiangshan-rtl: ## clone XiangShan at the pinned commit into XS_HOME and generate the core's RTL (166 MB download plus mill's Scala libraries; about 10 GB of memory; 9 minutes on 4 cores)
	$(SYSPY) verification/fetch.py xiangshan
	test -d $(XS_HOME)/.git || { mkdir -p $(XS_HOME) && cd $(XS_HOME) && git init -q && git remote add origin https://github.com/OpenXiangShan/XiangShan && git fetch -q --depth 1 origin $(XS_COMMIT) && git checkout -q FETCH_HEAD; }
	cd $(XS_HOME) && git submodule update --init --depth 1
	cd $(XS_HOME)/rocket-chip && git submodule update --init --depth 1 cde hardfloat
	cd $(XS_HOME)/openLLC && git submodule update --init --depth 1 openNCB
	MILL=$(abspath build/fetch/mill-dist-0.12.3-assembly.jar) XS_HOME=$(abspath $(XS_HOME)) bash cpu/elaborate-xiangshan.sh

xiangshan-sim: ## run firmware on the generated XiangShan core, with the weight path on its bus (make xiangshan-rtl first, or XS_RTL=; about 12 minutes)
	$(call need,$(XS_RTL)/XSTop.sv,run make xiangshan-rtl first; or set XS_RTL to the build/rtl directory of an elaborated XiangShan: see cpu/README.md)
	$(PY) cpu/sim/run_xs_sim.py --xs-rtl $(XS_RTL)

flash: ## flash-management layer against the NAND simulator: 5 seeds, sanitizers, 8 planted faults; about 7 minutes
	python3 operating-system/flash/run_tests.py

flash-quick: ## the flash-management tests once, with sanitizers, without the planted faults; about a minute
	python3 operating-system/flash/run_tests.py --seeds 1 --no-mutations --out build/flash_quick.json

driver: ## Linux driver against the RTL, in QEMU (the kernel and QEMU that make driver-deps builds, or LINUX= and QEMU=; drivers/README.md)
	$(call need,$(QEMU),run make driver-deps first; or set LINUX= and QEMU= (drivers/README.md))
	$(call need,$(LINUX)/arch/riscv/boot/Image,run make driver-deps first; or set LINUX= and QEMU= (drivers/README.md))
	$(PY) drivers/run_driver_test.py --linux $(abspath $(LINUX)) --qemu $(abspath $(QEMU))

mech: ## mechanical model: interference, envelope, heights, mass, STEP, pictures (needs CADPY=python with cadquery; see mechanical/README.md)
	$(SYSPY) mechanical/export_placement.py
	$(CADPY) -W ignore mechanical/build_cad.py

spec: ## tokens per weight sweep with tree-speculative decoding: Ternary Bonsai 1.7B drafting for 8B (make fetch WHAT=spec; llama-cpp-python in the venv; the 8B model's pass alone took 11 minutes on 4 cores). Other pairs: DRAFT= TARGET= SPEC_FLAGS=
	$(call need,$(DRAFT),run make fetch WHAT=spec first; or set DRAFT= and TARGET=)
	$(call need,$(TARGET),run make fetch WHAT=spec first; or set DRAFT= and TARGET=)
	$(PY) npu/model/spec_tree.py --draft $(DRAFT) --target $(TARGET) $(SPEC_FLAGS) --out build/spec_tree.json

route: ## route the main board: plane vias, signals by gridroute.c, power planes, supply links, KiCad's DRC and count, NAND lane serpentines (needs a C compiler; about 25 minutes, most of it on one core)
	$(SYSPY) motherboard/gen/route.py plan
	$(SYSPY) motherboard/gen/route.py grid --seconds $(GRID_SECONDS) --first $(ROUTE_FIRST) --then $(ROUTE_THEN)
	$(SYSPY) motherboard/gen/route.py finish
	$(SYSPY) motherboard/gen/tune.py

tune: ## match the routed board's NAND byte lanes in delay with serpentines (make route runs it; a tuned board is left alone)
	$(SYSPY) motherboard/gen/tune.py

ir-drop: ## DC voltage drop of the five core rails in the routed board's copper, regulator inductor to SoC balls (needs pcbnew; numpy and scipy in the venv)
	$(SYSPY) motherboard/gen/ir_drop.py

whole-model: ## Ternary Bonsai 1.7B end to end with the weight path's arithmetic against float and llama.cpp (make fetch WHAT=bonsai-1.7b; llama-cpp-python in the venv; about 4 minutes on 2 cores)
	$(call need,$(DRAFT),run make fetch WHAT=bonsai-1.7b first; or set DRAFT=)
	$(PY) -I npu/model/whole_model.py --model $(DRAFT)

route-plot: ## draw the routed board's copper layers: motherboard/kicad/plots/routed-layers.png (needs kicad-cli, node with playwright, Pillow)
	$(SYSPY) motherboard/gen/plot_routed.py

autoroute: ## for comparison: the same board through Freerouting 2.1.0 (make fetch WHAT=autoroute, or FREEROUTING=; a JDK; about 30 minutes)
	$(call need,$(FREEROUTING),run make fetch WHAT=autoroute first; or set FREEROUTING=)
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
linux: ## verified boot chain to Linux in QEMU (three Ubuntu packages: make fetch WHAT=linux, or KERNEL_DEB= BUSYBOX_DEB= OPENSBI_DEB=)
	$(call need,$(KERNEL_DEB),run make fetch WHAT=linux first)
	$(call need,$(BUSYBOX_DEB),run make fetch WHAT=linux first)
	$(call need,$(OPENSBI_DEB),run make fetch WHAT=linux first)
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
synth: ## gate counts with Yosys (the Nangate 45 nm library: make fetch WHAT=synth, or NANGATE=)
	$(call need,$(NANGATE),run make fetch WHAT=synth first; or set NANGATE=)
	$(PY) verification/synth.py --liberty $(NANGATE)
weights: ## weight statistics of a real model, and the 16 x 576 test slice the NPU and SoC tests use (SmolLM2-135M: make fetch WHAT=model, or MODEL=)
	$(call need,$(MODEL),run make fetch WHAT=model first; or set MODEL=)
	$(PY) memory/model/weight_stats.py $(MODEL) --out verification/results/weight_stats.json --export-dir npu/tb/vectors
planes: ## bit-plane sensitivity of a real model (as make weights); about 15 minutes
	$(call need,$(MODEL),run make fetch WHAT=model first; or set MODEL=)
	$(PY) memory/model/plane_sensitivity.py $(MODEL) --out verification/results/plane_sensitivity.json
pages: ## collect real memory pages and measure compression ratios
	$(PY) memory/model/collect_pages.py --out verification/results/page_compression.json
