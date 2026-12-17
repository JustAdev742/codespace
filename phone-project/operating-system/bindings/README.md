# Device-tree bindings

What the device tree in `../strata-s1.dtsi` and `../strata-one.dts` needs from Linux's binding
schemas, and the check that it gets it (`make dts-check`, `../check_dt_schema.py`).

| File | What it is |
|---|---|
| `riscv/strata.yaml` | The board and SoC compatibles (`strata,strata-one`, `strata,s1`) |
| `misc/strata,carousel-v1.yaml` | Carousel weight streamer |
| `misc/strata,lamina-v1.yaml` | Lamina matrix-vector engine, with a phandle to its streamer |
| `misc/strata,spc-v1.yaml` | Page compressor |
| `cache/strata,commons-v1.yaml` | Commons shared SRAM pool controller |
| `soc/strata/strata,s1-sysctl.yaml` | System controller (clocks, resets, power domains, sensors) |
| `mailbox/strata,s1-security-mailbox.yaml` | Mailbox to the security island |
| `linux-6.17.patch` | Changes to eight existing Linux bindings: the `strata` and `xiangshan` vendor prefixes, the two XiangShan cores in `riscv/cpus.yaml`, and an S1 entry in the SoC-specific lists of the APLIC, IMSIC, CLINT, SPI, GPIO and I²C bindings |

The prototype's binding stays beside its driver (`drivers/linux/strata,weight-path-proto.yaml`) and is
checked with these.

## What the check does

It takes `Documentation/devicetree/bindings` from the Linux 6.17 tarball (checked against
kernel.org's SHA-256), applies the patch, adds the files above, and then, as the kernel's
`dt_binding_check` and `dtbs_check` do:

1. checks each added or changed binding against dtschema's meta-schemas (`dt-doc-validate`);
2. compiles each binding's example and checks it against the processed schema;
3. compiles `strata-one.dts` and checks it with `dt-validate -m`, which also reports every node whose
   compatible no schema matches;
4. compares the five regulator nodes with `power/results/tps6287x_design.json`: the part, the rail
   name, and that the start-up voltage of the part's strap lies inside the node's voltage range;
5. plants nine faults in copies of the device tree and requires each to add at least one error.
   Two of the three regulator faults (a strap address that is not the design's, a part of another
   current rating) pass the schemas and are caught only by step 4.

Result (`verification/results/dt_schema.json`, dtschema 2026.12, dtc 1.7.0): no meta-schema
errors, 8 of 8 examples pass, 61 nodes with a compatible and no errors, the regulator nodes match
the design, 9 of 9 planted faults caught. Four nodes have no binding, by design: the GPU, display controller, ISP and video codec are
disabled placeholders until their suppliers are chosen.

## What the check changed in the device tree

- The CPU extension lists now name only extensions that 6.17's binding defines: B became zba, zbb and
  zbs, C is also listed as zca and zcd (the binding wants zca named with zcb and zcmop), and 14 RVA23
  names the binding lacks (ziccif, za64rs, supm, sdtrig and others) were removed, with a comment.
- Linux's APLIC, IMSIC, SPI, GPIO and I²C bindings require a chip-specific compatible before the
  generic one; the nodes now start with `strata,s1-...`.
- The timer was `riscv,aclint-mtimer`, which no Linux binding defines. It is now the CLINT that
  XiangShan's generator emits (`sifive,clint0`, as its own device tree shows), which the kernel
  documents and OpenSBI drives. Linux uses `sstc` for its timer and the IMSIC for IPIs.
- The size properties on the project's blocks (`strata,channels`, `strata,rows`, `strata,ways` and
  others) were dropped: the blocks report their sizes in a capability register, as the prototype's
  does, and device-tree reviewers ask for discoverable values to be read from hardware.
- The driver binding's maintainer entry lacked an e-mail address, which the meta-schema requires.

## Limits

These bindings describe a chip that does not exist. They have the form an upstream submission
needs, but they are not accepted kernel ABI: the vendor prefixes are proposals (XiangShan's own
generated device tree says `ICT,xiangshan`, which the lower-case prefix rule does not allow), the
maintainer address is a placeholder in the reserved `.invalid` domain, and the system controller
gains clock, reset and power-domain cells only when its drivers are written.
