# Validation

What the engine is tested against, where the reference comes from, and what the last run measured. The tables are written by a script from the test
results, so they cannot drift away from the code:

```bash
./dev.sh test                 # about a minute and a half on four cores
node tools/validation.mjs     # fills the tables below
```

<!-- run -->
Measured 2026-12-23 on the tree at or just after commit 881afb8, Intel(R) Xeon(R) Processor @ 2.10GHz, 4 logical CPUs, Linux x64.
<!-- end -->

How to read it: **Allowed** is the range a test enforces; outside it, the test run fails. *Reported only* means that there is no reference to hold the
number against. All reference values with their pages and test numbers are in [reference-data.md](reference-data.md); reasons for bounds that
changed are in [DECISIONS.md](DECISIONS.md), section 5. The engine is compared with theory and with published measurements of real vehicles. It is
not compared with BeamNG.drive, which was not measured.

The vehicles are generic. `sedan` stands for a mid-size front-wheel-drive saloon such as a Honda Accord, `hatch` for a hot hatchback such as a Golf
GTI, `coupe` for a rear-wheel-drive car such as a BMW 330i, `pickup` for a full-size crew cab such as an F-150.

## Statics

*Wheel loads sum to the weight within 0.1 %. A parked car on a 30 % grade moves less than 1 mm in 60 s.*

<!-- table: statics.wheel_loads_sum_to_weight statics.parked_on_a_30_percent_grade trailer.statics_semi trailer.statics_caravan -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `statics.wheel_loads_sum_to_weight` | sedan load over weight | 1.0000 | 0.9990 to 1.0010 |
| `statics.wheel_loads_sum_to_weight` | hatch load over weight | 1.0000 | 0.9990 to 1.0010 |
| `statics.wheel_loads_sum_to_weight` | coupe load over weight | 1.0000 | 0.9990 to 1.0010 |
| `statics.wheel_loads_sum_to_weight` | pickup load over weight | 1.0000 | 0.9990 to 1.0010 |
| `statics.wheel_loads_sum_to_weight` | kart load over weight | 1.0000 | 0.9990 to 1.0010 |
| `statics.parked_on_a_30_percent_grade` | sedan creep uphill | 0.346 mm in 60 s | 0 to 1 |
| `statics.parked_on_a_30_percent_grade` | sedan jitter uphill | 0.14 mm/s | 0 to 0.5 |
| `statics.parked_on_a_30_percent_grade` | sedan creep downhill | 0.74 mm in 60 s | 0 to 1 |
| `statics.parked_on_a_30_percent_grade` | sedan jitter downhill | 0.231 mm/s | 0 to 0.5 |
| `statics.parked_on_a_30_percent_grade` | pickup creep uphill | 0.499 mm in 60 s | 0 to 1 |
| `statics.parked_on_a_30_percent_grade` | pickup jitter uphill | 0.152 mm/s | 0 to 0.5 |
| `statics.parked_on_a_30_percent_grade` | pickup creep downhill | 0.598 mm in 60 s | 0 to 1 |
| `statics.parked_on_a_30_percent_grade` | pickup jitter downhill | 0.352 mm/s | 0 to 0.5 |
| `trailer.statics_semi` | wheel loads over weight | 99.98 % | 99.90 to 100.10 |
| `trailer.statics_semi` | share of the trailer on the hitch | 0.370 | 0.335 to 0.395 |
| `trailer.statics_semi` | stretch of the coupling | 1.74 mm | 0 to 5 |
| `trailer.statics_caravan` | wheel loads over weight | 100.00 % | 99.90 to 100.10 |
| `trailer.statics_caravan` | share of the trailer on the hitch | 0.0736 | 0.058 to 0.082 |
| `trailer.statics_caravan` | stretch of the coupling | 0.0832 mm | 0 to 5 |
<!-- end -->

## Structure

*Cantilever bending and tube torsion within 3 % of beam theory.* The free tube is compared with Euler-Bernoulli frequencies. Torsional stiffness of the
generated bodies is held against the 17 to 40 kN m/deg stated for passenger cars
([Chalmers 2015](https://publications.lib.chalmers.se/records/fulltext/219391/219391.pdf)); the pickup has a ladder frame with a bed that is not
part of that range's cars, and passes it all the same. The axial crush of a square tube follows the mean crushing force of Abramowicz and Wierzbicki
(reference-data.md, section 6.1).

<!-- table: structure.cantilever_bending structure.tube_torsion structure.axial_crush_absorbs_the_energy structure.plastic_hinge_dissipates_moment_times_angle flex.modes_of_a_free_tube flex.generated_bodies -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `structure.cantilever_bending` | tip deflection / beam theory, 1 elements | 1.000 | 0.970 to 1.030 |
| `structure.cantilever_bending` | tip deflection / beam theory, 2 elements | 1.000 | 0.970 to 1.030 |
| `structure.cantilever_bending` | tip deflection / beam theory, 6 elements | 1.000 | 0.970 to 1.030 |
| `structure.tube_torsion` | twist / torsion theory | 1.000 | 0.970 to 1.030 |
| `structure.axial_crush_absorbs_the_energy` | crush | 0.486 m | 0.42 to 0.52 |
| `structure.axial_crush_absorbs_the_energy` | energy balance error | 0.00926 | 0 to 0.01 |
| `structure.axial_crush_absorbs_the_energy` | plastic share | 0.99 | 0.90 to 1.01 |
| `structure.plastic_hinge_dissipates_moment_times_angle` | hinge rotation | 0.957 rad | 0.5 to 1.6 |
| `structure.plastic_hinge_dissipates_moment_times_angle` | plastic work / (moment x rotation) | 1.00 | 0.85 to 1.05 |
| `structure.plastic_hinge_dissipates_moment_times_angle` | energy balance error | 0.00517 | 0 to 0.02 |
| `structure.plastic_hinge_dissipates_moment_times_angle` | tip drop | 0.813 m | 0.3 to 1 |
| `flex.modes_of_a_free_tube` | first bending frequency / theory | 1.014 | 0.970 to 1.030 |
| `flex.modes_of_a_free_tube` | second bending frequency / theory | 1.044 | 0.970 to 1.050 |
| `flex.generated_bodies` | sedan steady give covered by the modes | 0.735 | 0.6 to 1 |
| `flex.generated_bodies` | sedan lowest mode | 10.1 Hz | reported only |
| `flex.generated_bodies` | sedan torsional stiffness | 19.1 kN m/deg | 17 to 40 |
| `flex.generated_bodies` | hatch steady give covered by the modes | 0.755 | 0.6 to 1 |
| `flex.generated_bodies` | hatch lowest mode | 9.26 Hz | reported only |
| `flex.generated_bodies` | hatch torsional stiffness | 19.2 kN m/deg | 17 to 40 |
| `flex.generated_bodies` | coupe steady give covered by the modes | 0.82 | 0.6 to 1 |
| `flex.generated_bodies` | coupe lowest mode | 11.4 Hz | reported only |
| `flex.generated_bodies` | coupe torsional stiffness | 20.1 kN m/deg | 17 to 40 |
| `flex.generated_bodies` | pickup steady give covered by the modes | 0.81 | 0.6 to 1 |
| `flex.generated_bodies` | pickup lowest mode | 7.72 Hz | reported only |
| `flex.generated_bodies` | pickup torsional stiffness | 23.2 kN m/deg | 17 to 40 |
| `flex.generated_bodies` | truck steady give covered by the modes | 0.984 | 0.6 to 1 |
| `flex.generated_bodies` | truck lowest mode | 4.35 Hz | reported only |
| `flex.generated_bodies` | truck torsional stiffness | 11.8 kN m/deg | reported only |
| `flex.generated_bodies` | bus steady give covered by the modes | 0.939 | 0.6 to 1 |
| `flex.generated_bodies` | bus lowest mode | 10.9 Hz | reported only |
| `flex.generated_bodies` | bus torsional stiffness | 97.8 kN m/deg | reported only |
| `flex.generated_bodies` | buggy steady give covered by the modes | 0.909 | 0.6 to 1 |
| `flex.generated_bodies` | buggy lowest mode | 12.4 Hz | reported only |
| `flex.generated_bodies` | buggy torsional stiffness | 0.882 kN m/deg | reported only |
<!-- end -->

## Energy

*An undamped frame that rings in its lowest modes shows less than 0.1 % of critical damping. In every crash, kinetic energy lost equals deformation plus
friction plus damping within 2 %.* Real body shells have about 0.5 % ([Volvo XC90, Chalmers](https://odr.chalmers.se/bitstreams/6edcda5e-433c-4559-bf55-765025b6e1e2/download)),
so the solver's own share has to be far below that.

"Unaccounted for" is the kinetic energy before the crash, minus what is left, minus every joule booked as plastic work, fracture, friction, damping, tire
slip, brakes and air drag, as a share of the kinetic energy before. The books hold measured work (force times distance as the integrator applied it), not
formulas that would balance by construction; section 4 of DECISIONS.md explains the difference.

<!-- table: structure.ringing_frame_keeps_its_energy structure.material_damping_is_booked structure.energy_books_of_a_struck_truss_converge structure.momentum_and_energy_across_waking_and_settling flex.waking_keeps_momentum_and_energy crash.energy_* crash.barrier_fast trailer.crash_caravan trailer.crash_semi damage.aftermath_* damage.loose_axle_keeps_its_energy capi.energy_books_balance_while_driving -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `structure.ringing_frame_keeps_its_energy` | lowest ringing frequency | 8.75 Hz | 5 to 60 |
| `structure.ringing_frame_keeps_its_energy` | added damping | 3.8 × 10^-4 % of critical | 0 to 0.02 |
| `structure.ringing_frame_keeps_its_energy` | energy band | 0.00179 | 0 to 0.02 |
| `structure.material_damping_is_booked` | damping booked / energy lost | 1.004 | 0.970 to 1.030 |
| `structure.energy_books_of_a_struck_truss_converge` | energy balance error at 400 Hz | 0.027 | 0 to 0.06 |
| `structure.energy_books_of_a_struck_truss_converge` | energy balance error at 3200 Hz | 0.0126 | 0 to 0.02 |
| `structure.momentum_and_energy_across_waking_and_settling` | momentum change on waking | 0 | 0 to 1.0 × 10^-5 |
| `structure.momentum_and_energy_across_waking_and_settling` | spin change on waking | 0 | 0 to 1.0 × 10^-5 |
| `structure.momentum_and_energy_across_waking_and_settling` | energy change on waking | 1.8 × 10^-8 | 0 to 1.0 × 10^-5 |
| `structure.momentum_and_energy_across_waking_and_settling` | momentum drift in 0.5 s | 1.8 × 10^-5 | 0 to 1.0 × 10^-4 |
| `structure.momentum_and_energy_across_waking_and_settling` | spin drift in 0.5 s | 1.3 × 10^-4 | 0 to 0.001 |
| `structure.momentum_and_energy_across_waking_and_settling` | time until settled | 0.12 s | 0 to 1.2 |
| `structure.momentum_and_energy_across_waking_and_settling` | momentum change overall | 1.8 × 10^-5 | 0 to 2.0 × 10^-4 |
| `structure.momentum_and_energy_across_waking_and_settling` | spin change overall | 1.3 × 10^-4 | 0 to 0.002 |
| `structure.momentum_and_energy_across_waking_and_settling` | energy lost by settling | 1.8 × 10^-4 | 0 to 0.02 |
| `flex.waking_keeps_momentum_and_energy` | momentum change | 0.00192 N s | 0 to 0.1 |
| `flex.waking_keeps_momentum_and_energy` | angular momentum change | 0.0202 N m s | 0 to 0.3 |
| `flex.waking_keeps_momentum_and_energy` | energy in the vibrations | 24 J | at least 1 |
| `flex.waking_keeps_momentum_and_energy` | energy that the rigid rest cannot hold, booked | 12.3 J | reported only |
| `flex.waking_keeps_momentum_and_energy` | energy not accounted for | 0.00738 J | 0 to 0.3 |
| `crash.energy_head_on` | head-on | 0.0296 % | -2 to 2 |
| `crash.energy_offset` | offset | 0.0224 % | -2 to 2 |
| `crash.energy_side` | side | -0.0898 % | -2 to 2 |
| `crash.energy_rear` | rear | -0.0323 % | -2 to 2 |
| `crash.barrier_fast` | energy unaccounted for | 0.00957 % | -2 to 2 |
| `crash.barrier_fast` | crush | 1.3 m | reported only |
| `crash.barrier_fast` | peak | 91 g | reported only |
| `trailer.crash_caravan` | energy unaccounted for | 0.0164 % | -2 to 2 |
| `trailer.crash_caravan` | peak force in the coupling | 105 kN | reported only |
| `trailer.crash_caravan` | still coupled | 1 | reported only |
| `trailer.crash_caravan` | speed left | 2.54 km/h | reported only |
| `trailer.crash_semi` | energy unaccounted for | -0.0259 % | -2 to 2 |
| `trailer.crash_semi` | peak force in the coupling | 597 kN | reported only |
| `trailer.crash_semi` | still coupled | 0 | reported only |
| `trailer.crash_semi` | speed left | 2.21 km/h | reported only |
| `damage.aftermath_hatch_sedan` | still moving with | 811 kJ | reported only |
| `damage.aftermath_hatch_sedan` | the crash itself: energy unaccounted for | 0.00771 % | -2 to 2 |
| `damage.aftermath_hatch_sedan` | what follows: energy made or lost | -3.9 × 10^-4 % of the energy before the crash | -1.5 to 1.5 |
| `damage.aftermath_hatch_hatch` | still moving with | 465 kJ | reported only |
| `damage.aftermath_hatch_hatch` | the crash itself: energy unaccounted for | 0.129 % | -2 to 2 |
| `damage.aftermath_hatch_hatch` | what follows: energy made or lost | 0.088 % of the energy before the crash | -1.5 to 1.5 |
| `damage.aftermath_hatch_kart` | still moving with | 604 kJ | reported only |
| `damage.aftermath_hatch_kart` | the crash itself: energy unaccounted for | -0.0104 % | -2 to 2 |
| `damage.aftermath_hatch_kart` | what follows: energy made or lost | -0.00821 % of the energy before the crash | -1.5 to 1.5 |
| `damage.aftermath_hatch_pickup` | still moving with | 196 kJ | reported only |
| `damage.aftermath_hatch_pickup` | the crash itself: energy unaccounted for | -0.143 % | -2 to 2 |
| `damage.aftermath_hatch_pickup` | what follows: energy made or lost | 7.7 × 10^-4 % of the energy before the crash | -1.5 to 1.5 |
| `damage.loose_axle_keeps_its_energy` | energy drift over 20 s | 0.00815 % | 0 to 0.1 |
| `damage.loose_axle_keeps_its_energy` | energy drift over 20 s | 0.0325 % | 0 to 0.1 |
| `capi.energy_books_balance_while_driving` | driving balance | 4.7 × 10^-5 of engine work | 0 to 0.02 |
<!-- end -->

## Momentum

*Conserved in vehicle-to-vehicle collisions within 0.1 %.*

<!-- table: crash.momentum_* trailer.coupling_keeps_momentum -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `crash.momentum_head_on` | momentum gained | 4.7 × 10^-5 % | 0 to 0.1 |
| `crash.momentum_side` | momentum gained | 2.4 × 10^-5 % | 0 to 0.1 |
| `trailer.coupling_keeps_momentum` | momentum gained | 3.8 × 10^-5 % | 0 to 0.1 |
| `trailer.coupling_keeps_momentum` | energy unaccounted for | 0.0265 % | -1 to 1 |
| `trailer.coupling_keeps_momentum` | momentum gained | 2.0 × 10^-5 % | 0 to 0.1 |
| `trailer.coupling_keeps_momentum` | energy unaccounted for | 0.0125 % | -1 to 1 |
<!-- end -->

## Handling

*In the linear range, yaw response within 5 % of the bicycle model.* The step steer of ISO 7401 at 80 km/h, compared with the two-degree-of-freedom
model with the same axle cornering stiffnesses, mass, inertia and relaxation lengths. The double lane change is ISO 3888-1 at 80 km/h with stability
control off; `clearance` is the distance to the nearest cone, so it must be above zero.

<!-- table: handling.* -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `handling.yaw_response_matches_the_bicycle_model` | sedan yaw steady over bicycle | 0.96 | 0.95 to 1.05 |
| `handling.yaw_response_matches_the_bicycle_model` | sedan yaw peak over bicycle | 0.97 | 0.95 to 1.05 |
| `handling.yaw_response_matches_the_bicycle_model` | sedan yaw history error | 0.0383 rms/rms | 0 to 0.05 |
| `handling.yaw_response_matches_the_bicycle_model` | hatch yaw steady over bicycle | 0.97 | 0.95 to 1.05 |
| `handling.yaw_response_matches_the_bicycle_model` | hatch yaw peak over bicycle | 0.97 | 0.95 to 1.05 |
| `handling.yaw_response_matches_the_bicycle_model` | hatch yaw history error | 0.0346 rms/rms | 0 to 0.05 |
| `handling.yaw_response_matches_the_bicycle_model` | coupe yaw steady over bicycle | 0.99 | 0.95 to 1.05 |
| `handling.yaw_response_matches_the_bicycle_model` | coupe yaw peak over bicycle | 1.00 | 0.95 to 1.05 |
| `handling.yaw_response_matches_the_bicycle_model` | coupe yaw history error | 0.00862 rms/rms | 0 to 0.05 |
| `handling.yaw_response_matches_the_bicycle_model` | pickup yaw steady over bicycle | 0.98 | 0.95 to 1.05 |
| `handling.yaw_response_matches_the_bicycle_model` | pickup yaw peak over bicycle | 0.97 | 0.95 to 1.05 |
| `handling.yaw_response_matches_the_bicycle_model` | pickup yaw history error | 0.0293 rms/rms | 0 to 0.05 |
| `handling.double_lane_change_pickup` | pickup clearance | 0.112 m | 0 to 0.6 |
| `handling.double_lane_change_pickup` | pickup rear slip | 1.99 deg | 0.2 to 9 |
| `handling.double_lane_change_pickup` | pickup lateral | 0.68 g | 0.3 to 1.05 |
| `handling.double_lane_change_sedan` | sedan clearance | 0.0907 m | 0 to 0.6 |
| `handling.double_lane_change_sedan` | sedan rear slip | 1.83 deg | 0.2 to 9 |
| `handling.double_lane_change_sedan` | sedan lateral | 0.687 g | 0.3 to 1.05 |
| `handling.double_lane_change_hatch` | hatch clearance | 0.102 m | 0 to 0.6 |
| `handling.double_lane_change_hatch` | hatch rear slip | 1.6 deg | 0.2 to 9 |
| `handling.double_lane_change_hatch` | hatch lateral | 0.702 g | 0.3 to 1.05 |
| `handling.steering_torque` | sedan corner | 10.1 N m | 2 to 20 |
| `handling.steering_torque` | sedan other corner | -9.41 N m | -20 to -2 |
| `handling.steering_torque` | sedan parking | 48.1 N m | 20 to 80 |
| `handling.steering_torque` | sedan parking work | 222 J | 5 to 4000 |
| `handling.steering_torque` | sedan parking books | 2.5 × 10^-4 % | -1 to 1 |
| `handling.steering_torque` | truck corner | 29.7 N m | 10 to 80 |
| `handling.steering_torque` | truck other corner | -30 N m | -80 to -10 |
| `handling.steering_torque` | truck parking | 208 N m | 80 to 400 |
| `handling.steering_torque` | truck parking work | 1190 J | 5 to 4000 |
| `handling.steering_torque` | truck parking books | 3.1 × 10^-4 % | -1 to 1 |
| `handling.steering_torque` | kart corner | 3.8 N m | 2 to 20 |
| `handling.steering_torque` | kart other corner | -3.48 N m | -20 to -2 |
| `handling.steering_torque` | kart parking | 34.9 N m | 20 to 80 |
| `handling.steering_torque` | kart parking work | 12.3 J | 5 to 4000 |
| `handling.steering_torque` | kart parking books | -0.03 % | -1 to 1 |
| `handling.double_lane_change_coupe` | coupe clearance | 0.0798 m | 0 to 0.6 |
| `handling.double_lane_change_coupe` | coupe rear slip | 1.63 deg | 0.2 to 9 |
| `handling.double_lane_change_coupe` | coupe lateral | 0.677 g | 0.3 to 1.05 |
<!-- end -->

## Road performance

*0-100 km/h, 100-0 km/h and skidpad within published ranges for a comparable real car.* Instrumented tests by Car and Driver, converted from mph and feet
(reference-data.md, section 2.1). The bands are the published value of the cars named below with room for tires and surface.

| Vehicle | Compared with | 0-60 mph | 100-0 km/h | Skidpad |
|---|---|---|---|---|
| sedan | [2018 Honda Accord 1.5T](https://autos.yahoo.com/2018-honda-accord-1-5t-233000760.html), 1496 kg | 7.3 s | 39.1 m | 0.89 g |
| hatch | [2022 VW Golf GTI DCT](https://autos.yahoo.com/tested-2022-volkswagen-golf-gti-110000682.html), 1431 kg | 5.1 s | 36.3 m | 0.97 g |
| coupe | [2017 BMW 330i](https://autos.yahoo.com/2017-bmw-330i-automatic-195600351.html), 1619 kg, and [2019 on summer tires](https://autos.yahoo.com/does-rear-drive-sport-version-180000167.html) | 5.3-5.4 s | 36.0-40.3 m | 0.83-0.94 g |
| pickup | [2017 Ford F-150 3.5 4x4](https://autos.yahoo.com/2017-ford-f-150-3-232800627.html), [2018 F-150 2.7](https://autos.yahoo.com/2018-ford-f-150-2-220000697.html) | 5.7-5.9 s | 40.1-42.5 m | 0.76-0.79 g |
| truck, bus | [FMVSS 121 table II](https://www.ecfr.gov/current/title-49/subtitle-B/chapter-V/part-571/subpart-B/section-571.121): tractor without trailer stops from 60 mph within 71.6 m, a bus within 85.3 m | | | |
| bike | [BMW S 1000 RR, Cycle World 2010](https://issues.cycleworld.com/article/2010/6/1/bmw-by-the-numbers): 0-60 mph in 2.8 s, stops from 60 mph in 119 ft, which makes 38.9 m from 100 km/h | | | |
| kart | [About 3.5 s to 100 km/h](https://gokart36.pages.dev/shifter-karts/) for 125 cc shifter karts in general; no instrumented test found | | | |

<!-- table: road.* fleet.road_* -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `road.test_pickup` | pickup 0-100 | 5.18 s | 5 to 7 |
| `road.test_pickup` | pickup 100-0 | 44.1 m | 39 to 47.0 |
| `road.test_pickup` | pickup skidpad | 0.83 g | 0.72 to 0.86 |
| `road.test_sedan` | sedan 0-100 | 6.77 s | 6.2 to 8.2 |
| `road.test_sedan` | sedan 100-0 | 40.5 m | 35 to 42.0 |
| `road.test_sedan` | sedan skidpad | 0.89 g | 0.80 to 0.94 |
| `road.test_hatch` | hatch 0-100 | 5.57 s | 5 to 6.6 |
| `road.test_hatch` | hatch 100-0 | 36.7 m | 33.0 to 39.0 |
| `road.test_hatch` | hatch skidpad | 0.98 g | 0.90 to 1.03 |
| `road.test_coupe` | coupe 0-100 | 5.3 s | 4.8 to 6.2 |
| `road.test_coupe` | coupe 100-0 | 36.6 m | 33 to 40.0 |
| `road.test_coupe` | coupe skidpad | 0.96 g | 0.83 to 1.00 |
| `fleet.road_buggy` | wheel loads / weight | 1.0000 | 0.9990 to 1.0010 |
| `fleet.road_buggy` | lean at rest | 9.5 × 10^-4 deg | 0 to 0.5 |
| `fleet.road_buggy` | bobbing at 80 km/h on flat ground | 0.0171 mm/s | 0 to 25 |
| `fleet.road_buggy` | 0-100 km/h | 6.03 s | 4.5 to 8 |
| `fleet.road_buggy` | 100-0 km/h | 42.9 m | 36 to 50 |
| `fleet.road_buggy` | lean after braking | 7.2 × 10^-4 deg | 0 to 5 |
| `fleet.road_truck` | wheel loads / weight | 1.0000 | 0.9990 to 1.0010 |
| `fleet.road_truck` | lean at rest | 0.00483 deg | 0 to 0.5 |
| `fleet.road_truck` | bobbing at 80 km/h on flat ground | 0.0421 mm/s | 0 to 25 |
| `fleet.road_truck` | 0-60 km/h | 6.99 s | 4 to 9 |
| `fleet.road_truck` | 97-0 km/h | 50.7 m | 40 to 71.6 |
| `fleet.road_truck` | lean after braking | 0.0155 deg | 0 to 5 |
| `fleet.road_kart` | wheel loads / weight | 1.0000 | 0.9990 to 1.0010 |
| `fleet.road_kart` | lean at rest | 0.0186 deg | 0 to 0.5 |
| `fleet.road_kart` | bobbing at 80 km/h on flat ground | 0.034 mm/s | 0 to 25 |
| `fleet.road_kart` | 0-100 km/h | 4.57 s | 3 to 5.5 |
| `fleet.road_kart` | 100-0 km/h | 31 m | 24 to 40 |
| `fleet.road_kart` | lean after braking | 0.0674 deg | 0 to 5 |
| `fleet.road_bus` | wheel loads / weight | 1.0001 | 0.9990 to 1.0010 |
| `fleet.road_bus` | lean at rest | 0.00552 deg | 0 to 0.5 |
| `fleet.road_bus` | bobbing at 80 km/h on flat ground | 0.169 mm/s | 0 to 25 |
| `fleet.road_bus` | 0-60 km/h | 13.3 s | 9 to 20 |
| `fleet.road_bus` | 97-0 km/h | 52.7 m | 40 to 85.3 |
| `fleet.road_bus` | lean after braking | 0.11 deg | 0 to 5 |
| `fleet.road_bike` | wheel loads / weight | 1.0000 | 0.9990 to 1.0010 |
| `fleet.road_bike` | lean at rest | 1.8 × 10^-6 deg | 0 to 0.5 |
| `fleet.road_bike` | bobbing at 80 km/h on flat ground | 0.338 mm/s | 0 to 25 |
| `fleet.road_bike` | 0-100 km/h | 3.38 s | 2.8 to 4 |
| `fleet.road_bike` | 100-0 km/h | 44.5 m | 35 to 47 |
| `fleet.road_bike` | lean after braking | 6.7 × 10^-6 deg | 0 to 5 |
<!-- end -->

Weak spots: the motorcycle stops about 14 % later than the BMW, and the kart is slower and corners with far less grip than racing karts on soft slicks
are said to.

## Suspensions and drivetrains

Every kind of suspension at each end of the same car, and every engine with every gearbox, drive and differential. There is nothing published to
compare with; the test asks that they stand level, do not bob, corner, stop in a straight line and accelerate no faster than their power allows.

<!-- table: fleet.every_front_suspension fleet.every_rear_suspension fleet.every_drivetrain fleet.a_placed_car_does_not_lurch -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `fleet.every_front_suspension` | wheel loads off the weight by | 0.00138 % | 0 to 0.1 |
| `fleet.every_front_suspension` | lean at rest | 0.00836 deg | 0 to 0.3 |
| `fleet.every_front_suspension` | bobbing at 80 km/h | 0.0411 mm/s | 0 to 25 |
| `fleet.every_front_suspension` | least cornering | 0.845 g | 0.25 to 1 |
| `fleet.every_front_suspension` | sideways after 100-0 km/h | 0.0182 m | 0 to 0.6 |
| `fleet.every_front_suspension` | heading after 100-0 km/h | 0.0309 deg | 0 to 3 |
| `fleet.every_rear_suspension` | wheel loads off the weight by | 0.00831 % | 0 to 0.1 |
| `fleet.every_rear_suspension` | lean at rest | 0.023 deg | 0 to 0.3 |
| `fleet.every_rear_suspension` | bobbing at 80 km/h | 1.11 mm/s | 0 to 25 |
| `fleet.every_rear_suspension` | least cornering | 0.807 g | 0.25 to 1 |
| `fleet.every_rear_suspension` | sideways after 100-0 km/h | 0.146 m | 0 to 0.6 |
| `fleet.every_rear_suspension` | heading after 100-0 km/h | 0.567 deg | 0 to 3 |
| `fleet.every_drivetrain` | combinations | 27 | 27 |
| `fleet.every_drivetrain` | quickest to 100 km/h against energy / power | 1.47 | 1.05 to 2.3 |
| `fleet.every_drivetrain` | slowest | 2 | 1.05 to 2.3 |
| `fleet.every_drivetrain` | energy unaccounted for | 2.6 × 10^-4 % of the engine's work | 0 to 2 |
| `fleet.a_placed_car_does_not_lurch` | moves up or down by | 17.3 mm | 0 to 25 |
| `fleet.a_placed_car_does_not_lurch` | rolls with | 0.0115 rad/s | 0 to 0.12 |
<!-- end -->

## Crash

*56 km/h into a full-width rigid barrier: crush and deceleration within published ranges for the class.* From the signals of NHTSA NCAP tests (test
numbers in reference-data.md, section 1.2), filtered to CFC 60 as in SAE J211:

| Class | Tests | Dynamic crush | Time of zero velocity | Peak | Restitution |
|---|---|---|---|---|---|
| Mid-size saloons | Accord 10191 and 8035, Altima 7966, Camry 10146 | 0.64-0.75 m | 69-79 ms | 35-47 g | 0.15-0.23 |
| Rear-drive saloons | BMW 7857 and 11571, Mercedes 9248 | 0.57-0.60 m | 60-65 ms | 44-51 g | 0.15-0.27 |
| Compact | Golf SportWagen 9553 | 0.59 m | 60-61 ms | 52-56 g | 0.17 |
| Full-size pickups | F-150 9097, Silverado 10702 and 8316 | 0.69-0.76 m | 75-82 ms | 35-45 g | 0.11-0.18 |

<!-- table: crash.barrier_sedan crash.barrier_hatch crash.barrier_coupe crash.barrier_pickup crash.barrier_timestep -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `crash.barrier_sedan` | dynamic crush | 0.658 m | 0.6 to 0.78 |
| `crash.barrier_sedan` | time until it has stopped | 70 ms | 65 to 85 |
| `crash.barrier_sedan` | peak deceleration, CFC60 | 46.3 g | 33 to 48 |
| `crash.barrier_sedan` | time of peak | 52 ms | reported only |
| `crash.barrier_sedan` | restitution | 0.112 | 0.08 to 0.23 |
| `crash.barrier_sedan` | energy unaccounted for | -0.271 % | -2 to 2 |
| `crash.barrier_hatch` | dynamic crush | 0.661 m | 0.55 to 0.78 |
| `crash.barrier_hatch` | time until it has stopped | 70 ms | 60 to 85 |
| `crash.barrier_hatch` | peak deceleration, CFC60 | 46.9 g | 33 to 56 |
| `crash.barrier_hatch` | time of peak | 41.5 ms | reported only |
| `crash.barrier_hatch` | restitution | 0.172 | 0.05 to 0.23 |
| `crash.barrier_hatch` | energy unaccounted for | -0.175 % | -2 to 2 |
| `crash.barrier_coupe` | dynamic crush | 0.692 m | 0.55 to 0.78 |
| `crash.barrier_coupe` | time until it has stopped | 77 ms | 60 to 88 |
| `crash.barrier_coupe` | peak deceleration, CFC60 | 43.4 g | 33 to 50 |
| `crash.barrier_coupe` | time of peak | 32 ms | reported only |
| `crash.barrier_coupe` | restitution | 0.128 | 0.08 to 0.23 |
| `crash.barrier_coupe` | energy unaccounted for | -0.199 % | -2 to 2 |
| `crash.barrier_pickup` | dynamic crush | 0.668 m | 0.65 to 0.80 |
| `crash.barrier_pickup` | time until it has stopped | 75.5 ms | 65 to 90 |
| `crash.barrier_pickup` | peak deceleration, CFC60 | 43.2 g | 34.5 to 55 |
| `crash.barrier_pickup` | time of peak | 46.5 ms | reported only |
| `crash.barrier_pickup` | restitution | 0.0485 | 0.03 to 0.2 |
| `crash.barrier_pickup` | energy unaccounted for | -0.236 % | -2 to 2 |
| `crash.barrier_timestep` | change of crush with half the step | -1.71 % | -3 to 3 |
| `crash.barrier_timestep` | change of energy lost | 0.888 % | -3 to 3 |
| `crash.barrier_timestep` | change of time to 98 % of it | -3.75 ms | -4 to 4 |
<!-- end -->

Weak spots: the generated cars spring back less than real ones, the pickup most of all (0.05 against 0.11 at least), and the hatchback crushes 7 cm
further than the Golf. Peak deceleration of the saloon sits at the upper end of its class.

The others have no published barrier test that could be found. They have to fold, not bounce, and keep their books:

<!-- table: fleet.barrier_* -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `fleet.barrier_bus` | crush | 1.4 m | 0.6 to 1.8 |
| `fleet.barrier_bus` | peak deceleration, CFC60 | 24.4 g | 10 to 60 |
| `fleet.barrier_bus` | restitution | 0.0997 | 0 to 0.35 |
| `fleet.barrier_bus` | energy unaccounted for | -0.0142 % | -2 to 2 |
| `fleet.barrier_buggy` | crush | 0.42 m | 0.3 to 0.8 |
| `fleet.barrier_buggy` | peak deceleration, CFC60 | 60.1 g | 10 to 80 |
| `fleet.barrier_buggy` | restitution | 0.216 | 0 to 0.35 |
| `fleet.barrier_buggy` | energy unaccounted for | 0.208 % | -2 to 2 |
| `fleet.barrier_kart` | crush | 0.242 m | 0.15 to 0.6 |
| `fleet.barrier_kart` | peak deceleration, CFC60 | 116 g | 10 to 130 |
| `fleet.barrier_kart` | restitution | 0.111 | 0 to 0.35 |
| `fleet.barrier_kart` | energy unaccounted for | -0.235 % | -2 to 2 |
| `fleet.barrier_truck` | crush | 0.592 m | 0.4 to 1.1 |
| `fleet.barrier_truck` | peak deceleration, CFC60 | 46 g | 10 to 60 |
| `fleet.barrier_truck` | restitution | 0.203 | 0 to 0.35 |
| `fleet.barrier_truck` | energy unaccounted for | -0.227 % | -2 to 2 |
| `fleet.barrier_bike` | crush | 0.595 m | 0.3 to 1 |
| `fleet.barrier_bike` | peak deceleration, CFC60 | 98.3 g | 10 to 130 |
| `fleet.barrier_bike` | restitution | 0.16 | 0 to 0.35 |
| `fleet.barrier_bike` | energy unaccounted for | -0.00127 % | -2 to 2 |
<!-- end -->

### No tunnelling at 400 km/h

Against a wall without thickness, no node and no wheel may end up behind it. For two cars at 400 km/h closing speed the test asks how much of the
closing speed is left.

<!-- table: crash.wall_400_* crash.closing_400_* -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `crash.wall_400_pickup` | nodes behind the wall | 0 | 0 |
| `crash.wall_400_pickup` | wheels behind the wall | 0 | 0 |
| `crash.wall_400_pickup` | energy unaccounted for | -0.071 % | -2 to 2 |
| `crash.wall_400_pickup` | crush | 2.5 m | reported only |
| `crash.wall_400_coupe` | nodes behind the wall | 0 | 0 |
| `crash.wall_400_coupe` | wheels behind the wall | 0 | 0 |
| `crash.wall_400_coupe` | energy unaccounted for | 0.163 % | -2 to 2 |
| `crash.wall_400_coupe` | crush | 2.01 m | reported only |
| `crash.wall_400_sedan` | nodes behind the wall | 0 | 0 |
| `crash.wall_400_sedan` | wheels behind the wall | 0 | 0 |
| `crash.wall_400_sedan` | energy unaccounted for | -0.0134 % | -2 to 2 |
| `crash.wall_400_sedan` | crush | 2.17 m | reported only |
| `crash.wall_400_kart` | nodes behind the wall | 0 | 0 |
| `crash.wall_400_kart` | wheels behind the wall | 0 | 0 |
| `crash.wall_400_kart` | energy unaccounted for | -0.0651 % | -2 to 2 |
| `crash.wall_400_kart` | crush | 1.21 m | reported only |
| `crash.wall_400_hatch` | nodes behind the wall | 0 | 0 |
| `crash.wall_400_hatch` | wheels behind the wall | 0 | 0 |
| `crash.wall_400_hatch` | energy unaccounted for | -0.244 % | -2 to 2 |
| `crash.wall_400_hatch` | crush | 2.06 m | reported only |
| `crash.closing_400_pickup` | closing speed left | 29.4 % | -10 to 50 |
| `crash.closing_400_pickup` | energy unaccounted for | -0.0396 % | -2 to 2 |
| `crash.closing_400_sedan` | closing speed left | -0.00451 % | -10 to 25 |
| `crash.closing_400_sedan` | energy unaccounted for | -0.0666 % | -2 to 2 |
<!-- end -->

## Damage that changes the driving

<!-- table: damage.tie_rod_bends_toe damage.broken_shaft_drives_nothing damage.holed_radiator_overheats damage.cut_tire_goes_flat damage.barrier_breaks_the_front_only damage.torn_off_parts_come_to_rest damage.scattered_parts_stay_on_fine_ground damage.mesh_follows -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `damage.tie_rod_bends_toe` | left toe before | 0.0152 deg | reported only |
| `damage.tie_rod_bends_toe` | left toe after | 0.957 deg | reported only |
| `damage.tie_rod_bends_toe` | toe changed by | 0.941 deg | 0.3 to 60 |
| `damage.tie_rod_bends_toe` | the other wheel by | 0.0535 deg | 0 to 5 |
| `damage.broken_shaft_drives_nothing` | speed without driveshafts | 2.4 × 10^-4 m/s | -0.05 to 0.05 |
| `damage.broken_shaft_drives_nothing` | speed with them | 4.95 m/s | reported only |
| `damage.holed_radiator_overheats` | coolant, sound | 84.8 C | reported only |
| `damage.holed_radiator_overheats` | coolant, holed | 163 C | reported only |
| `damage.holed_radiator_overheats` | engine health, sound | 1 | 1 |
| `damage.holed_radiator_overheats` | engine health, holed | 0.403 | 0 to 0.95 |
| `damage.cut_tire_goes_flat` | pressure left | 0 | 0 to 0.35 |
| `damage.cut_tire_goes_flat` | pressure of the others | 1.01 | 0.95 to 1.05 |
| `damage.barrier_breaks_the_front_only` | hole in the radiator | 0.258 | 0.2 to 1 |
| `damage.barrier_breaks_the_front_only` | rear doors | 0 | 0 |
| `damage.barrier_breaks_the_front_only` | drag area against new | 1.68 | 1.05 to 2.5 |
| `damage.torn_off_parts_come_to_rest` | panels torn off | 6 | 1 to 20 |
| `damage.torn_off_parts_come_to_rest` | fastest part after 20 s | 4.7 × 10^-4 m/s | 0 to 0.05 |
| `damage.torn_off_parts_come_to_rest` | lowest part | 0.0199 m | -0.05 to 0.5 |
| `damage.scattered_parts_stay_on_fine_ground` | cells of | 2 m | reported only |
| `damage.scattered_parts_stay_on_fine_ground` | lowest part of the cars | 0.0134 m | -0.06 to 0.5 |
| `damage.scattered_parts_stay_on_fine_ground` | farthest part from its car | 67.5 m | 10 to 150 |
| `damage.scattered_parts_stay_on_fine_ground` | cells of | 0.4 m | reported only |
| `damage.scattered_parts_stay_on_fine_ground` | lowest part of the cars | 0.0141 m | -0.06 to 0.5 |
| `damage.scattered_parts_stay_on_fine_ground` | farthest part from its car | 64.6 m | 10 to 150 |
| `damage.mesh_follows` | undamaged: largest shift of a vertex | 0.0292 mm | 0 to 0.5 |
| `damage.mesh_follows` | nose pushed back | 0.461 m | 0.25 to 0.85 |
| `damage.mesh_follows` | tail moved | 0.0107 m | 0 to 0.03 |
| `damage.mesh_follows` | normals off unit length | 1.8 × 10^-7 | 0 to 0.001 |
<!-- end -->

## Tires

The model is a brush of three ribs and eight cells each on a carcass with its own mass-less deflection (`core/src/tire.cpp` names its sources). It is
compared with measured stiffness, relaxation length and peak friction (reference-data.md, sections 4.1 to 4.5).

<!-- table: tire.* -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `tire.combined_slip_comes_out_of_the_patch` | combined force limit | 0.997 F/Fz | 0.8 to 1.15 |
| `tire.combined_slip_comes_out_of_the_patch` | lateral left at 20% braking slip | 0.34 | 0.1 to 0.6 |
| `tire.combined_slip_comes_out_of_the_patch` | slide direction error | 0 deg | 0 to 6 |
| `tire.relaxation_and_camber` | relaxation length | 0.5 m | 0.2 to 0.9 |
| `tire.relaxation_and_camber` | camber thrust coefficient | 0.9 1/rad | 0.5 to 1.8 |
| `tire.stiffness_and_peak_are_in_the_published_range` | cornering stiffness per load | 19.1 1/rad | 12 to 30 |
| `tire.stiffness_and_peak_are_in_the_published_range` | peak lateral | 0.991 Fy/Fz | 0.85 to 1.15 |
| `tire.stiffness_and_peak_are_in_the_published_range` | peak slip angle | 7 deg | 4 to 10 |
| `tire.stiffness_and_peak_are_in_the_published_range` | sliding over peak | 0.897 | 0.7 to 0.95 |
| `tire.stiffness_and_peak_are_in_the_published_range` | width of the 90% grip band | 19.5 deg | 6 to 30 |
| `tire.steady_force_does_not_depend_on_the_step` | steady force 100 to 3200Hz | 0.216 % | 0 to 0.5 |
| `tire.load_sensitivity` | peak drop 2 to 6 kN | 0.0827 fraction | 0.03 to 0.25 |
| `tire.load_is_the_slope_of_the_stored_energy` | flat ground: load | 6.5 × 10^-4 % | 0 to 1 |
| `tire.load_is_the_slope_of_the_stored_energy` | flat ground: moment / (load x radius) | 0.00707 % | 0 to 1 |
| `tire.load_is_the_slope_of_the_stored_energy` | probed ground: load | 6.53 % | 0 to 8 |
| `tire.load_is_the_slope_of_the_stored_energy` | probed ground: moment / (load x radius) | 4.42 % | 0 to 6 |
<!-- end -->

### Surfaces

| Surface | Source of the friction values |
|---|---|
| Dry and wet asphalt, concrete, gravel, earth, packed snow, ice | Wong, *Theory of Ground Vehicles*, 2nd ed., p. 26, [as quoted here](https://hpwizard.com/tire-friction-coefficient.html), given relative to a tire of peak friction 1 on dry asphalt |
| Sinking in sand, mud and snow | Bekker-Wong pressure-sinkage and Janosi-Hanamoto shear; sand from [PoliTo 16627, table 2.1](https://webthesis.biblio.polito.it/16627/1/tesi.pdf), mud between clayey soil there and "heavy clay WES 40" of [arXiv 2506.22579, table A2](https://arxiv.org/pdf/2506.22579), snow from [Lines et al. 2021](https://par.nsf.gov/servlets/purl/10304353) |
| Grass, rumble strip, metal | Estimated. No source was found |

The numbers in use are in `core/src/world.cpp`. Friction of loose snow and of the cohesion of snow are estimates too.

## Trailers

The sway test follows ISO 9815 (a steering pulse at speed, damping ratio of the angle in the coupling).

<!-- table: trailer.drive_semi trailer.drive_caravan trailer.uncouple_and_couple -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `trailer.drive_semi` | time to speed | 30 s | reported only |
| `trailer.drive_semi` | damping ratio of the sway | 0.679 | 0.05 to 1 |
| `trailer.drive_semi` | angle left after a lane change | 0.00703 deg | 0 to 1 |
| `trailer.drive_semi` | deceleration | 0.659 g | 0.4 to 1 |
| `trailer.drive_semi` | angle while braking | 0.136 deg | 0 to 3 |
| `trailer.drive_semi` | stretch of the coupling | 3 mm | 0 to 12 |
| `trailer.drive_caravan` | time to speed | 11.8 s | reported only |
| `trailer.drive_caravan` | damping ratio of the sway | 0.107 | 0.05 to 1 |
| `trailer.drive_caravan` | angle left after a lane change | 0.208 deg | 0 to 1 |
| `trailer.drive_caravan` | deceleration | 0.81 g | 0.55 to 1 |
| `trailer.drive_caravan` | angle while braking | 0.793 deg | 0 to 3 |
| `trailer.drive_caravan` | stretch of the coupling | 0.579 mm | 0 to 12 |
| `trailer.uncouple_and_couple` | height it stands at | 10.7 mm | -40 to 20 |
| `trailer.uncouple_and_couple` | how far the trailer moved | 5.99 mm | 0 to 20 |
| `trailer.uncouple_and_couple` | tractor pulled out by | 9.55 m | reported only |
| `trailer.uncouple_and_couple` | stretch of the coupling | 2.95 mm | 0 to 12 |
<!-- end -->

## Convergence

*Halving the timestep changes key results by less than 3 %.* For the crash see `crash.barrier_timestep` above.

<!-- table: convergence.halving_the_timestep tire.steady_force_does_not_depend_on_the_step -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `convergence.halving_the_timestep` | 0-100 | 0.0237 relative | 0 to 0.03 |
| `convergence.halving_the_timestep` | 100-0 | 0.0069 relative | 0 to 0.03 |
| `convergence.halving_the_timestep` | skidpad | 2.4 × 10^-4 relative | 0 to 0.03 |
| `convergence.halving_the_timestep` | yaw rate | 1.8 × 10^-4 relative | 0 to 0.03 |
| `tire.steady_force_does_not_depend_on_the_step` | steady force 100 to 3200Hz | 0.216 % | 0 to 0.5 |
<!-- end -->

## Detail levels and sleep

<!-- table: detail.* flex.sag_is_kept_once flex.both_solvers_* rest.* -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `detail.traffic_crashes_in_full` | difference in crush | 1.11 mm | -30 to 30 |
| `detail.traffic_crashes_in_full` | energy unaccounted for | -0.152 % | -2 to 2 |
| `detail.pushes_reach_a_car_that_is_ahead` | full: speed / (F t / m) | 1.003 | 0.980 to 1.020 |
| `detail.pushes_reach_a_car_that_is_ahead` | standard: speed / (F t / m) | 1.003 | 0.980 to 1.020 |
| `detail.pushes_reach_a_car_that_is_ahead` | traffic: speed / (F t / m) | 1.003 | 0.980 to 1.020 |
| `detail.levels_drive_alike` | sedan, standard: off after 4 s | 0.187 m of 85 | 0 to 0.5 |
| `detail.levels_drive_alike` | sedan, standard: heading | -0.0247 deg | -0.5 to 0.5 |
| `detail.levels_drive_alike` | sedan, traffic: off after 4 s | 0.233 m of 85 | 0 to 0.5 |
| `detail.levels_drive_alike` | sedan, traffic: heading | -0.0546 deg | -0.5 to 0.5 |
| `detail.levels_drive_alike` | pickup, standard: off after 4 s | 0.124 m of 85 | 0 to 0.5 |
| `detail.levels_drive_alike` | pickup, standard: heading | 0.0478 deg | -0.5 to 0.5 |
| `detail.levels_drive_alike` | pickup, traffic: off after 4 s | 0.119 m of 85 | 0 to 0.5 |
| `detail.levels_drive_alike` | pickup, traffic: heading | 0.0428 deg | -0.5 to 0.5 |
| `detail.switching_shows_no_jump` | body, always in full | 0.049 mm | 0 to 0.5 |
| `detail.switching_shows_no_jump` | body, while switching | 0.387 mm | 0 to 1 |
| `detail.switching_shows_no_jump` | wheels, always in full | 0.0519 mm | 0 to 0.5 |
| `detail.switching_shows_no_jump` | wheels, while switching | 0.412 mm | 0 to 1 |
| `flex.sag_is_kept_once` | sedan moved by | 1.06 mm | 0 to 2 |
| `flex.sag_is_kept_once` | sedan energy | 1.13 of what it was | 0.7 to 1.4 |
| `flex.sag_is_kept_once` | pickup moved by | 0.606 mm | 0 to 2 |
| `flex.sag_is_kept_once` | pickup energy | 1.06 of what it was | 0.7 to 1.4 |
| `flex.sag_is_kept_once` | truck moved by | 1.03 mm | 0 to 2 |
| `flex.sag_is_kept_once` | truck energy | 1.02 of what it was | 0.7 to 1.4 |
| `flex.both_solvers_ride_alike` | sedan pitch left after 1 s | 0.0409 of the first | 0 to 0.5 |
| `flex.both_solvers_ride_alike` | sedan largest difference | 0.365 % | 0 to 2 |
| `flex.both_solvers_ride_alike` | truck pitch left after 1 s | 0.0423 of the first | 0 to 0.5 |
| `flex.both_solvers_ride_alike` | truck largest difference | 0.0815 % | 0 to 2 |
| `flex.both_solvers_drive_alike` | distance after 4 s | 83.5 m | 60 to 120 |
| `flex.both_solvers_drive_alike` | difference along | 0.0413 m | -0.1 to 0.1 |
| `flex.both_solvers_drive_alike` | difference across | 0.0103 m | -0.1 to 0.1 |
| `flex.both_solvers_drive_alike` | difference in heading | 0.0543 deg | -0.3 to 0.3 |
| `rest.snapshot_while_asleep` | struck car has moved by | 2.32 m | 0.2 to 50 |
| `rest.parked_car_sleeps_and_stays` | asleep after | 2.44 s | 1 to 8 |
| `rest.parked_car_sleeps_and_stays` | moved by waking up | 0.0562 mm | 0 to 0.1 |
| `rest.parked_car_sleeps_and_stays` | moved in 60 s asleep | 0 mm | 0 to 1.0 × 10^-6 |
| `rest.wrecks_sleep` | both asleep after | 4.8 s | 1 to 12 |
| `rest.wrecks_sleep` | energy books | -0.0913 % | -2 to 2 |
| `rest.wakes_when_it_matters` | speed after driving off | 13.3 m/s | 5 to 40 |
| `rest.hit_while_asleep` | speed of the struck car, slept over not | 1.007 | 0.960 to 1.040 |
| `rest.hit_while_asleep` | momentum, slept over not | 1.000 | 0.990 to 1.010 |
<!-- end -->

## Robustness

*10,000 randomised runs of drops, rollovers, kerb strikes, pile-ups and random inputs, with no NaN, no explosions and no energy gain.* The usual test run
does the first 200, in four parts. The long run is `./dev.sh robust 10000`; its last result is in the table of PROGRESS.md.

<!-- table: robust.* -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `robust.random_runs` | runs | 200 | reported only |
| `robust.random_runs` | runs with bent or broken parts | 155 | reported only |
| `robust.random_runs` | simulated | 935 car seconds | reported only |
| `robust.random_runs` | energy unaccounted for, median | 0.0331 % | reported only |
| `robust.random_runs` | 99th percentile | 0.519 % | reported only |
| `robust.random_runs` | faults | 0 | 0 |
| `robust.random_runs` | largest energy gain | 0.56 % | 0 to 2 |
| `robust.random_runs` | largest energy loss | -0.46 % | -5 to 0 |
| `robust.random_runs` | wall time | 50.7 s | reported only |
| `robust.no_car_is_built_of_tiny_members` | shortest member | 95 mm | 70 to 1000 |
<!-- end -->

## Determinism

*Matching state hashes across every platform that can be run here, over 60 simulated seconds that include a crash.* `./dev.sh hashes` runs one
scene of 60 s in six parts (every sample vehicle over asphalt, rough soft ground, a ramp and a kerb into crates and a wall, and two cars head-on) on x64 (clang and gcc), on ARM64 (gcc, under QEMU, not on an ARM chip) and in WebAssembly (V8), and compares every hash. macOS, Windows and
real ARM hardware were not tested.

## Documented exceptions

- Random runs may be off by +2 % and -5 % of the energy turned over (the brief says 2 % for "every crash"). The largest errors come from rare events such as
  a car that rolls over its own torn-off axle. In the last long run they stayed within the figures given in PROGRESS.md.
- The restitution of the pickup is below the published range, see Crash.
- Skidpad of the hatch and the pickup and braking of the pickup lie within the band of the test but a few percent beyond the car they are compared with.
