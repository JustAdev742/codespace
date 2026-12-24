# Validation

What the engine is tested against, where the reference comes from, and what the last run measured. The tables are written by a script from the test
results, so they cannot drift away from the code:

```bash
./dev.sh test                 # about a minute and a half on four cores
node tools/validation.mjs     # fills the tables below
```

<!-- run -->
Measured 2026-12-24 on the tree at or just after commit eb3b75a, Intel(R) Xeon(R) Processor @ 2.10GHz, 4 logical CPUs, Linux x64.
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
| `statics.parked_on_a_30_percent_grade` | sedan creep uphill | 0.301 mm in 60 s | 0 to 1 |
| `statics.parked_on_a_30_percent_grade` | sedan jitter uphill | 0.15 mm/s | 0 to 0.5 |
| `statics.parked_on_a_30_percent_grade` | sedan creep downhill | 0.427 mm in 60 s | 0 to 1 |
| `statics.parked_on_a_30_percent_grade` | sedan jitter downhill | 0.134 mm/s | 0 to 0.5 |
| `statics.parked_on_a_30_percent_grade` | pickup creep uphill | 0.512 mm in 60 s | 0 to 1 |
| `statics.parked_on_a_30_percent_grade` | pickup jitter uphill | 0.226 mm/s | 0 to 0.5 |
| `statics.parked_on_a_30_percent_grade` | pickup creep downhill | 0.569 mm in 60 s | 0 to 1 |
| `statics.parked_on_a_30_percent_grade` | pickup jitter downhill | 0.169 mm/s | 0 to 0.5 |
| `trailer.statics_semi` | wheel loads over weight | 100.00 % | 99.90 to 100.10 |
| `trailer.statics_semi` | share of the trailer on the hitch | 0.369 | 0.335 to 0.395 |
| `trailer.statics_semi` | stretch of the coupling | 1.74 mm | 0 to 5 |
| `trailer.statics_caravan` | wheel loads over weight | 100.00 % | 99.90 to 100.10 |
| `trailer.statics_caravan` | share of the trailer on the hitch | 0.0732 | 0.058 to 0.082 |
| `trailer.statics_caravan` | stretch of the coupling | 0.0824 mm | 0 to 5 |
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
| `flex.generated_bodies` | sedan steady give covered by the modes | 0.731 | 0.6 to 1 |
| `flex.generated_bodies` | sedan lowest mode | 15.5 Hz | reported only |
| `flex.generated_bodies` | sedan torsional stiffness | 18.9 kN m/deg | 17 to 40 |
| `flex.generated_bodies` | hatch steady give covered by the modes | 0.74 | 0.6 to 1 |
| `flex.generated_bodies` | hatch lowest mode | 14.5 Hz | reported only |
| `flex.generated_bodies` | hatch torsional stiffness | 18.7 kN m/deg | 17 to 40 |
| `flex.generated_bodies` | coupe steady give covered by the modes | 0.827 | 0.6 to 1 |
| `flex.generated_bodies` | coupe lowest mode | 9.91 Hz | reported only |
| `flex.generated_bodies` | coupe torsional stiffness | 19.8 kN m/deg | 17 to 40 |
| `flex.generated_bodies` | pickup steady give covered by the modes | 0.814 | 0.6 to 1 |
| `flex.generated_bodies` | pickup lowest mode | 8.72 Hz | reported only |
| `flex.generated_bodies` | pickup torsional stiffness | 22 kN m/deg | 17 to 40 |
| `flex.generated_bodies` | truck steady give covered by the modes | 0.984 | 0.6 to 1 |
| `flex.generated_bodies` | truck lowest mode | 4.35 Hz | reported only |
| `flex.generated_bodies` | truck torsional stiffness | 11.8 kN m/deg | reported only |
| `flex.generated_bodies` | bus steady give covered by the modes | 0.939 | 0.6 to 1 |
| `flex.generated_bodies` | bus lowest mode | 10.9 Hz | reported only |
| `flex.generated_bodies` | bus torsional stiffness | 98 kN m/deg | reported only |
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
| `structure.momentum_and_energy_across_waking_and_settling` | time until settled | 0.08 s | 0 to 1.2 |
| `structure.momentum_and_energy_across_waking_and_settling` | momentum change overall | 1.8 × 10^-5 | 0 to 2.0 × 10^-4 |
| `structure.momentum_and_energy_across_waking_and_settling` | spin change overall | 1.3 × 10^-4 | 0 to 0.002 |
| `structure.momentum_and_energy_across_waking_and_settling` | energy lost by settling | 1.9 × 10^-5 | 0 to 0.02 |
| `flex.waking_keeps_momentum_and_energy` | momentum change | 0.00108 N s | 0 to 0.1 |
| `flex.waking_keeps_momentum_and_energy` | angular momentum change | 0.00131 N m s | 0 to 0.3 |
| `flex.waking_keeps_momentum_and_energy` | energy in the vibrations | 24 J | at least 1 |
| `flex.waking_keeps_momentum_and_energy` | energy that the rigid rest cannot hold, booked | 12 J | reported only |
| `flex.waking_keeps_momentum_and_energy` | energy not accounted for | 0.0019 J | 0 to 0.3 |
| `crash.energy_rear` | rear | 0.0177 % | -2 to 2 |
| `crash.energy_head_on` | head-on | -0.0584 % | -2 to 2 |
| `crash.energy_offset` | offset | -0.0364 % | -2 to 2 |
| `crash.energy_side` | side | -0.0717 % | -2 to 2 |
| `crash.barrier_fast` | energy unaccounted for | -0.0376 % | -2 to 2 |
| `crash.barrier_fast` | crush | 1.44 m | reported only |
| `crash.barrier_fast` | peak | 66.1 g | reported only |
| `trailer.crash_caravan` | energy unaccounted for | -0.0837 % | -2 to 2 |
| `trailer.crash_caravan` | peak force in the coupling | 103 kN | reported only |
| `trailer.crash_caravan` | still coupled | 1 | reported only |
| `trailer.crash_caravan` | speed left | 1.69 km/h | reported only |
| `trailer.crash_semi` | energy unaccounted for | -0.152 % | -2 to 2 |
| `trailer.crash_semi` | peak force in the coupling | 450 kN | reported only |
| `trailer.crash_semi` | still coupled | 0 | reported only |
| `trailer.crash_semi` | speed left | 4.44 km/h | reported only |
| `damage.aftermath_hatch_pickup` | still moving with | 128 kJ | reported only |
| `damage.aftermath_hatch_pickup` | the crash itself: energy unaccounted for | 0.00294 % | -2 to 2 |
| `damage.aftermath_hatch_pickup` | what follows: energy made or lost | 4.9 × 10^-4 % of the energy before the crash | -1.5 to 1.5 |
| `damage.aftermath_hatch_sedan` | still moving with | 793 kJ | reported only |
| `damage.aftermath_hatch_sedan` | the crash itself: energy unaccounted for | -0.0426 % | -2 to 2 |
| `damage.aftermath_hatch_sedan` | what follows: energy made or lost | 0.0342 % of the energy before the crash | -1.5 to 1.5 |
| `damage.aftermath_hatch_hatch` | still moving with | 425 kJ | reported only |
| `damage.aftermath_hatch_hatch` | the crash itself: energy unaccounted for | 0.142 % | -2 to 2 |
| `damage.aftermath_hatch_hatch` | what follows: energy made or lost | 0.0228 % of the energy before the crash | -1.5 to 1.5 |
| `damage.aftermath_hatch_kart` | still moving with | 669 kJ | reported only |
| `damage.aftermath_hatch_kart` | the crash itself: energy unaccounted for | -0.00605 % | -2 to 2 |
| `damage.aftermath_hatch_kart` | what follows: energy made or lost | -1.4 × 10^-4 % of the energy before the crash | -1.5 to 1.5 |
| `damage.loose_axle_keeps_its_energy` | energy drift over 20 s | 0.00815 % | 0 to 0.1 |
| `damage.loose_axle_keeps_its_energy` | energy drift over 20 s | 0.0325 % | 0 to 0.1 |
| `capi.energy_books_balance_while_driving` | driving balance | 4.8 × 10^-5 of engine work | 0 to 0.02 |
<!-- end -->

## Momentum

*Conserved in vehicle-to-vehicle collisions within 0.1 %.*

<!-- table: crash.momentum_* trailer.coupling_keeps_momentum -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `crash.momentum_head_on` | momentum gained | 2.6 × 10^-5 % | 0 to 0.1 |
| `crash.momentum_side` | momentum gained | 4.7 × 10^-5 % | 0 to 0.1 |
| `trailer.coupling_keeps_momentum` | momentum gained | 6.8 × 10^-5 % | 0 to 0.1 |
| `trailer.coupling_keeps_momentum` | energy unaccounted for | 0.00255 % | -1 to 1 |
| `trailer.coupling_keeps_momentum` | momentum gained | 3.5 × 10^-5 % | 0 to 0.1 |
| `trailer.coupling_keeps_momentum` | energy unaccounted for | 0.0113 % | -1 to 1 |
<!-- end -->

## Handling

*In the linear range, yaw response within 5 % of the bicycle model.* The step steer of ISO 7401 at 80 km/h, compared with the two-degree-of-freedom
model with the same axle cornering stiffnesses, mass, inertia and relaxation lengths. The double lane change is ISO 3888-1 at 80 km/h with stability
control off; `clearance` is the distance to the nearest cone, so it must be above zero.

<!-- table: handling.* -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `handling.double_lane_change_hatch` | hatch clearance | 0.103 m | 0 to 0.6 |
| `handling.double_lane_change_hatch` | hatch rear slip | 1.63 deg | 0.2 to 9 |
| `handling.double_lane_change_hatch` | hatch lateral | 0.709 g | 0.3 to 1.05 |
| `handling.steering_torque` | sedan corner | 10.1 N m | 2 to 20 |
| `handling.steering_torque` | sedan other corner | -9.4 N m | -20 to -2 |
| `handling.steering_torque` | sedan parking | 47.9 N m | 20 to 80 |
| `handling.steering_torque` | sedan parking work | 222 J | 5 to 4000 |
| `handling.steering_torque` | sedan parking books | -0.00926 % | -1 to 1 |
| `handling.steering_torque` | truck corner | 29.7 N m | 10 to 80 |
| `handling.steering_torque` | truck other corner | -30 N m | -80 to -10 |
| `handling.steering_torque` | truck parking | 208 N m | 80 to 400 |
| `handling.steering_torque` | truck parking work | 1190 J | 5 to 4000 |
| `handling.steering_torque` | truck parking books | -5.9 × 10^-4 % | -1 to 1 |
| `handling.steering_torque` | kart corner | 3.8 N m | 2 to 20 |
| `handling.steering_torque` | kart other corner | -3.48 N m | -20 to -2 |
| `handling.steering_torque` | kart parking | 34.9 N m | 20 to 80 |
| `handling.steering_torque` | kart parking work | 12.3 J | 5 to 4000 |
| `handling.steering_torque` | kart parking books | -0.0304 % | -1 to 1 |
| `handling.double_lane_change_coupe` | coupe clearance | 0.0789 m | 0 to 0.6 |
| `handling.double_lane_change_coupe` | coupe rear slip | 1.65 deg | 0.2 to 9 |
| `handling.double_lane_change_coupe` | coupe lateral | 0.677 g | 0.3 to 1.05 |
| `handling.yaw_response_matches_the_bicycle_model` | sedan yaw steady over bicycle | 0.96 | 0.95 to 1.05 |
| `handling.yaw_response_matches_the_bicycle_model` | sedan yaw peak over bicycle | 0.96 | 0.95 to 1.05 |
| `handling.yaw_response_matches_the_bicycle_model` | sedan yaw history error | 0.0397 rms/rms | 0 to 0.05 |
| `handling.yaw_response_matches_the_bicycle_model` | hatch yaw steady over bicycle | 0.97 | 0.95 to 1.05 |
| `handling.yaw_response_matches_the_bicycle_model` | hatch yaw peak over bicycle | 0.97 | 0.95 to 1.05 |
| `handling.yaw_response_matches_the_bicycle_model` | hatch yaw history error | 0.0336 rms/rms | 0 to 0.05 |
| `handling.yaw_response_matches_the_bicycle_model` | coupe yaw steady over bicycle | 1.00 | 0.95 to 1.05 |
| `handling.yaw_response_matches_the_bicycle_model` | coupe yaw peak over bicycle | 1.01 | 0.95 to 1.05 |
| `handling.yaw_response_matches_the_bicycle_model` | coupe yaw history error | 0.00719 rms/rms | 0 to 0.05 |
| `handling.yaw_response_matches_the_bicycle_model` | pickup yaw steady over bicycle | 0.98 | 0.95 to 1.05 |
| `handling.yaw_response_matches_the_bicycle_model` | pickup yaw peak over bicycle | 0.95 | 0.95 to 1.05 |
| `handling.yaw_response_matches_the_bicycle_model` | pickup yaw history error | 0.0327 rms/rms | 0 to 0.05 |
| `handling.double_lane_change_pickup` | pickup clearance | 0.0995 m | 0 to 0.6 |
| `handling.double_lane_change_pickup` | pickup rear slip | 1.97 deg | 0.2 to 9 |
| `handling.double_lane_change_pickup` | pickup lateral | 0.67 g | 0.3 to 1.05 |
| `handling.double_lane_change_sedan` | sedan clearance | 0.0905 m | 0 to 0.6 |
| `handling.double_lane_change_sedan` | sedan rear slip | 1.86 deg | 0.2 to 9 |
| `handling.double_lane_change_sedan` | sedan lateral | 0.689 g | 0.3 to 1.05 |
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
| `road.test_hatch` | hatch 0-100 | 5.56 s | 5 to 6.6 |
| `road.test_hatch` | hatch 100-0 | 36.7 m | 33.0 to 39.0 |
| `road.test_hatch` | hatch skidpad | 0.98 g | 0.90 to 1.03 |
| `road.test_coupe` | coupe 0-100 | 5.3 s | 4.8 to 6.2 |
| `road.test_coupe` | coupe 100-0 | 36.5 m | 33 to 40.0 |
| `road.test_coupe` | coupe skidpad | 0.98 g | 0.83 to 1.00 |
| `road.test_pickup` | pickup 0-100 | 5.18 s | 5 to 7 |
| `road.test_pickup` | pickup 100-0 | 44.1 m | 39 to 47.0 |
| `road.test_pickup` | pickup skidpad | 0.84 g | 0.72 to 0.86 |
| `road.test_sedan` | sedan 0-100 | 6.96 s | 6.2 to 8.2 |
| `road.test_sedan` | sedan 100-0 | 40.4 m | 35 to 42.0 |
| `road.test_sedan` | sedan skidpad | 0.90 g | 0.80 to 0.94 |
| `fleet.road_kart` | wheel loads / weight | 1.0000 | 0.9990 to 1.0010 |
| `fleet.road_kart` | lean at rest | 0.0186 deg | 0 to 0.5 |
| `fleet.road_kart` | bobbing at 80 km/h on flat ground | 0.0357 mm/s | 0 to 25 |
| `fleet.road_kart` | 0-100 km/h | 4.57 s | 3 to 5.5 |
| `fleet.road_kart` | 100-0 km/h | 31 m | 24 to 40 |
| `fleet.road_kart` | lean after braking | 0.0675 deg | 0 to 5 |
| `fleet.road_bus` | wheel loads / weight | 0.9999 | 0.9990 to 1.0010 |
| `fleet.road_bus` | lean at rest | 0.00338 deg | 0 to 0.5 |
| `fleet.road_bus` | bobbing at 80 km/h on flat ground | 0.176 mm/s | 0 to 25 |
| `fleet.road_bus` | 0-60 km/h | 13.3 s | 9 to 20 |
| `fleet.road_bus` | 97-0 km/h | 52.5 m | 40 to 85.3 |
| `fleet.road_bus` | lean after braking | 0.148 deg | 0 to 5 |
| `fleet.road_bike` | wheel loads / weight | 1.0000 | 0.9990 to 1.0010 |
| `fleet.road_bike` | lean at rest | 1.6 × 10^-6 deg | 0 to 0.5 |
| `fleet.road_bike` | bobbing at 80 km/h on flat ground | 0.0952 mm/s | 0 to 25 |
| `fleet.road_bike` | 0-100 km/h | 3.39 s | 2.8 to 4 |
| `fleet.road_bike` | 100-0 km/h | 44.8 m | 35 to 47 |
| `fleet.road_bike` | lean after braking | 2.7 × 10^-8 deg | 0 to 5 |
| `fleet.road_buggy` | wheel loads / weight | 1.0000 | 0.9990 to 1.0010 |
| `fleet.road_buggy` | lean at rest | 9.6 × 10^-4 deg | 0 to 0.5 |
| `fleet.road_buggy` | bobbing at 80 km/h on flat ground | 0.0212 mm/s | 0 to 25 |
| `fleet.road_buggy` | 0-100 km/h | 6.03 s | 4.5 to 8 |
| `fleet.road_buggy` | 100-0 km/h | 42.9 m | 36 to 50 |
| `fleet.road_buggy` | lean after braking | 0.00224 deg | 0 to 5 |
| `fleet.road_truck` | wheel loads / weight | 1.0000 | 0.9990 to 1.0010 |
| `fleet.road_truck` | lean at rest | 0.0055 deg | 0 to 0.5 |
| `fleet.road_truck` | bobbing at 80 km/h on flat ground | 0.0434 mm/s | 0 to 25 |
| `fleet.road_truck` | 0-60 km/h | 6.99 s | 4 to 9 |
| `fleet.road_truck` | 97-0 km/h | 50.6 m | 40 to 71.6 |
| `fleet.road_truck` | lean after braking | 0.00363 deg | 0 to 5 |
<!-- end -->

Weak spots: the motorcycle stops about 14 % later than the BMW, and the kart is slower and corners with far less grip than racing karts on soft slicks
are said to.

## Suspensions and drivetrains

Every kind of suspension at each end of the same car, and every engine with every gearbox, drive and differential. There is nothing published to
compare with; the test asks that they stand level, do not bob, corner, stop in a straight line and accelerate no faster than their power allows.

<!-- table: fleet.every_front_suspension fleet.every_rear_suspension fleet.every_drivetrain fleet.a_placed_car_does_not_lurch -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `fleet.every_front_suspension` | wheel loads off the weight by | 5.7 × 10^-4 % | 0 to 0.1 |
| `fleet.every_front_suspension` | lean at rest | 0.00521 deg | 0 to 0.3 |
| `fleet.every_front_suspension` | bobbing at 80 km/h | 0.0379 mm/s | 0 to 25 |
| `fleet.every_front_suspension` | least cornering | 0.845 g | 0.25 to 1 |
| `fleet.every_front_suspension` | sideways after 100-0 km/h | 0.0433 m | 0 to 0.6 |
| `fleet.every_front_suspension` | heading after 100-0 km/h | 0.178 deg | 0 to 3 |
| `fleet.every_rear_suspension` | wheel loads off the weight by | 0.00491 % | 0 to 0.1 |
| `fleet.every_rear_suspension` | lean at rest | 0.0244 deg | 0 to 0.3 |
| `fleet.every_rear_suspension` | bobbing at 80 km/h | 1.26 mm/s | 0 to 25 |
| `fleet.every_rear_suspension` | least cornering | 0.818 g | 0.25 to 1 |
| `fleet.every_rear_suspension` | sideways after 100-0 km/h | 0.221 m | 0 to 0.6 |
| `fleet.every_rear_suspension` | heading after 100-0 km/h | 0.839 deg | 0 to 3 |
| `fleet.every_drivetrain` | combinations | 27 | 27 |
| `fleet.every_drivetrain` | quickest to 100 km/h against energy / power | 1.47 | 1.05 to 2.3 |
| `fleet.every_drivetrain` | slowest | 1.99 | 1.05 to 2.3 |
| `fleet.every_drivetrain` | energy unaccounted for | 2.5 × 10^-4 % of the engine's work | 0 to 2 |
| `fleet.a_placed_car_does_not_lurch` | moves up or down by | 18.3 mm | 0 to 25 |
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
| `crash.barrier_sedan` | dynamic crush | 0.688 m | 0.6 to 0.78 |
| `crash.barrier_sedan` | time until it has stopped | 70 ms | 65 to 85 |
| `crash.barrier_sedan` | peak deceleration, CFC60 | 44.8 g | 33 to 48 |
| `crash.barrier_sedan` | time of peak | 48 ms | reported only |
| `crash.barrier_sedan` | restitution | 0.124 | 0.08 to 0.23 |
| `crash.barrier_sedan` | energy unaccounted for | -0.214 % | -2 to 2 |
| `crash.barrier_hatch` | dynamic crush | 0.672 m | 0.55 to 0.78 |
| `crash.barrier_hatch` | time until it has stopped | 71 ms | 60 to 85 |
| `crash.barrier_hatch` | peak deceleration, CFC60 | 44 g | 33 to 56 |
| `crash.barrier_hatch` | time of peak | 42.5 ms | reported only |
| `crash.barrier_hatch` | restitution | 0.0952 | 0.05 to 0.23 |
| `crash.barrier_hatch` | energy unaccounted for | -0.233 % | -2 to 2 |
| `crash.barrier_coupe` | dynamic crush | 0.692 m | 0.55 to 0.78 |
| `crash.barrier_coupe` | time until it has stopped | 77.5 ms | 60 to 88 |
| `crash.barrier_coupe` | peak deceleration, CFC60 | 38.3 g | 33 to 50 |
| `crash.barrier_coupe` | time of peak | 42.5 ms | reported only |
| `crash.barrier_coupe` | restitution | 0.152 | 0.08 to 0.23 |
| `crash.barrier_coupe` | energy unaccounted for | -0.169 % | -2 to 2 |
| `crash.barrier_pickup` | dynamic crush | 0.702 m | 0.65 to 0.80 |
| `crash.barrier_pickup` | time until it has stopped | 76.5 ms | 65 to 90 |
| `crash.barrier_pickup` | peak deceleration, CFC60 | 45.2 g | 34.5 to 55 |
| `crash.barrier_pickup` | time of peak | 50.5 ms | reported only |
| `crash.barrier_pickup` | restitution | 0.121 | 0.08 to 0.2 |
| `crash.barrier_pickup` | energy unaccounted for | -0.185 % | -2 to 2 |
| `crash.barrier_timestep` | change of crush with half the step | -0.612 % | -3 to 3 |
| `crash.barrier_timestep` | change of energy lost | -0.0418 % | -3 to 3 |
| `crash.barrier_timestep` | change of time to 98 % of it | -1.25 ms | -4 to 4 |
<!-- end -->

Weak spots: the generated cars spring back less than real ones, the pickup most of all (0.05 against 0.11 at least), and the hatchback crushes 7 cm
further than the Golf. Peak deceleration of the saloon sits at the upper end of its class.

The others have no published barrier test that could be found. They have to fold, not bounce, and keep their books:

<!-- table: fleet.barrier_* fleet.no_vehicle_is_a_rubber_ball -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `fleet.barrier_buggy` | crush | 0.415 m | 0.3 to 0.8 |
| `fleet.barrier_buggy` | peak deceleration, CFC60 | 59.4 g | 10 to 80 |
| `fleet.barrier_buggy` | restitution | 0.147 | 0 to 0.35 |
| `fleet.barrier_buggy` | energy unaccounted for | 0.107 % | -2 to 2 |
| `fleet.barrier_kart` | crush | 0.243 m | 0.15 to 0.6 |
| `fleet.barrier_kart` | peak deceleration, CFC60 | 86.5 g | 10 to 130 |
| `fleet.barrier_kart` | restitution | 0.114 | 0 to 0.35 |
| `fleet.barrier_kart` | energy unaccounted for | 0.0173 % | -2 to 2 |
| `fleet.barrier_truck` | crush | 0.569 m | 0.4 to 1.1 |
| `fleet.barrier_truck` | peak deceleration, CFC60 | 43.3 g | 10 to 60 |
| `fleet.barrier_truck` | restitution | 0.147 | 0 to 0.35 |
| `fleet.barrier_truck` | energy unaccounted for | -0.0698 % | -2 to 2 |
| `fleet.barrier_bike` | crush | 0.55 m | 0.3 to 1 |
| `fleet.barrier_bike` | peak deceleration, CFC60 | 61.1 g | 10 to 130 |
| `fleet.barrier_bike` | restitution | 0.334 | 0 to 0.35 |
| `fleet.barrier_bike` | energy unaccounted for | -0.026 % | -2 to 2 |
| `fleet.barrier_bus` | crush | 1.41 m | 0.6 to 1.8 |
| `fleet.barrier_bus` | peak deceleration, CFC60 | 19.6 g | 10 to 60 |
| `fleet.barrier_bus` | restitution | 0.103 | 0 to 0.35 |
| `fleet.barrier_bus` | energy unaccounted for | -0.0311 % | -2 to 2 |
| `fleet.no_vehicle_is_a_rubber_ball` | truck at 25 km/h: restitution | 0.302 | 0 to 0.45 |
| `fleet.no_vehicle_is_a_rubber_ball` | truck at 40 km/h: restitution | 0.234 | 0 to 0.45 |
| `fleet.no_vehicle_is_a_rubber_ball` | bus at 25 km/h: restitution | 0.22 | 0 to 0.45 |
| `fleet.no_vehicle_is_a_rubber_ball` | bus at 40 km/h: restitution | 0.135 | 0 to 0.45 |
| `fleet.no_vehicle_is_a_rubber_ball` | crawler at 25 km/h: restitution | 0.289 | 0 to 0.45 |
| `fleet.no_vehicle_is_a_rubber_ball` | crawler at 40 km/h: restitution | 0.383 | 0 to 0.45 |
| `fleet.no_vehicle_is_a_rubber_ball` | buggy at 25 km/h: restitution | 0.366 | 0 to 0.45 |
| `fleet.no_vehicle_is_a_rubber_ball` | buggy at 40 km/h: restitution | 0.22 | 0 to 0.45 |
| `fleet.no_vehicle_is_a_rubber_ball` | kart at 25 km/h: restitution | 0.186 | 0 to 0.45 |
| `fleet.no_vehicle_is_a_rubber_ball` | kart at 40 km/h: restitution | 0.0801 | 0 to 0.45 |
| `fleet.no_vehicle_is_a_rubber_ball` | sedan at 25 km/h: restitution | 0.311 | 0 to 0.45 |
| `fleet.no_vehicle_is_a_rubber_ball` | sedan at 40 km/h: restitution | 0.209 | 0 to 0.45 |
<!-- end -->

### Poles

Rigid poles of 305 mm as in the tests of the US road administration (reference-data.md, section 1.4): a small car of 820 kg at 35 km/h gave way by 0.52 to 0.62 m with a peak force of 19 to 33
times its weight, pickups of about 2 t at 45 to 48 km/h by 0.79 to 0.92 m with 35 to 43 times. Our hatch has 1.3 t. Crush and force of the small
car lie in the range of the tests. **The pickup gives way by a tenth to a fifth less than the pickups of the tests did**, with a force at the upper end.

<!-- table: crash.pole_* world.thin_plates_and_poles_stop_a_car -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `crash.pole_small_car` | hatch, pole 0.00 m off the middle: crush | 0.54 m | 0.45 to 0.7 |
| `crash.pole_small_car` | peak force on the pole | 312 kN | reported only |
| `crash.pole_small_car` | peak force / weight | 24.6 | 10 to 45 |
| `crash.pole_small_car` | rebound | 0.216 | 0 to 0.4 |
| `crash.pole_small_car` | energy unaccounted for | -0.0249 % | -2 to 2 |
| `crash.pole_small_car` | hatch, pole 0.23 m off the middle: crush | 0.51 m | 0.45 to 0.7 |
| `crash.pole_small_car` | peak force on the pole | 275 kN | reported only |
| `crash.pole_small_car` | peak force / weight | 21.7 | 10 to 45 |
| `crash.pole_small_car` | rebound | 0.143 | 0 to 0.4 |
| `crash.pole_small_car` | energy unaccounted for | -0.0324 % | -2 to 2 |
| `crash.pole_small_car` | hatch, pole 0.47 m off the middle: crush | 0.605 m | 0.45 to 0.7 |
| `crash.pole_small_car` | peak force on the pole | 255 kN | reported only |
| `crash.pole_small_car` | peak force / weight | 20.1 | 10 to 45 |
| `crash.pole_small_car` | rebound | 0.0504 | 0 to 0.4 |
| `crash.pole_small_car` | energy unaccounted for | -0.00375 % | -2 to 2 |
| `crash.pole_pickup` | pickup, pole 0.00 m off the middle: crush | 0.721 m | 0.7 to 0.95 |
| `crash.pole_pickup` | peak force on the pole | 824 kN | reported only |
| `crash.pole_pickup` | peak force / weight | 41.6 | 10 to 45 |
| `crash.pole_pickup` | rebound | 0.174 | 0 to 0.4 |
| `crash.pole_pickup` | energy unaccounted for | -0.049 % | -2 to 2 |
| `world.thin_plates_and_poles_stop_a_car` | plate: how far the nose gave way | 1.87 m | 0.8 to 3.2 |
| `world.thin_plates_and_poles_stop_a_car` | pole: how far the nose gave way | 0.706 m | 0.4 to 1.4 |
<!-- end -->

### Roofs

A plate of 1829 x 762 mm pressed on one side of the roof as in FMVSS 216a. The law asks for 3 times the weight, and the IIHS measured 3.9 to 6.4 in recent cars (reference-data.md, section 1.5). Ours are at the strong end
of that and beyond it.

<!-- table: roof.* -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `roof.hatch` | strength / weight within 127 mm | 6.2 | 3 to 7 |
| `roof.hatch` | reached after | 88.5 mm | reported only |
| `roof.hatch` | work of the plate not found in the books | 5.4 × 10^-5 | 0 to 0.02 |
| `roof.coupe` | strength / weight within 127 mm | 6.81 | 3 to 7 |
| `roof.coupe` | reached after | 78.2 mm | reported only |
| `roof.coupe` | work of the plate not found in the books | 9.8 × 10^-5 | 0 to 0.02 |
| `roof.pickup` | strength / weight within 127 mm | 6.08 | 3 to 7 |
| `roof.pickup` | reached after | 127 mm | reported only |
| `roof.pickup` | work of the plate not found in the books | 8.9 × 10^-5 | 0 to 0.02 |
| `roof.sedan` | strength / weight within 127 mm | 6.31 | 3 to 7 |
| `roof.sedan` | reached after | 78.2 mm | reported only |
| `roof.sedan` | work of the plate not found in the books | 9.7 × 10^-5 | 0 to 0.02 |
<!-- end -->

### No tunnelling at 400 km/h

Against a wall without thickness, no node and no wheel may end up behind it. For two cars at 400 km/h closing speed the test asks how much of the
closing speed is left.

<!-- table: crash.wall_400_* crash.closing_400_* crash.the_ground_stands_still_for_every_contact -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `crash.wall_400_hatch` | nodes behind the wall | 0 | 0 |
| `crash.wall_400_hatch` | wheels behind the wall | 0 | 0 |
| `crash.wall_400_hatch` | energy unaccounted for | -0.152 % | -2 to 2 |
| `crash.wall_400_hatch` | crush | 1.98 m | reported only |
| `crash.wall_400_pickup` | nodes behind the wall | 0 | 0 |
| `crash.wall_400_pickup` | wheels behind the wall | 0 | 0 |
| `crash.wall_400_pickup` | energy unaccounted for | 9.2 × 10^-4 % | -2 to 2 |
| `crash.wall_400_pickup` | crush | 2.53 m | reported only |
| `crash.wall_400_coupe` | nodes behind the wall | 0 | 0 |
| `crash.wall_400_coupe` | wheels behind the wall | 0 | 0 |
| `crash.wall_400_coupe` | energy unaccounted for | -0.071 % | -2 to 2 |
| `crash.wall_400_coupe` | crush | 1.88 m | reported only |
| `crash.wall_400_sedan` | nodes behind the wall | 0 | 0 |
| `crash.wall_400_sedan` | wheels behind the wall | 0 | 0 |
| `crash.wall_400_sedan` | energy unaccounted for | -0.0665 % | -2 to 2 |
| `crash.wall_400_sedan` | crush | 2.17 m | reported only |
| `crash.wall_400_kart` | nodes behind the wall | 0 | 0 |
| `crash.wall_400_kart` | wheels behind the wall | 0 | 0 |
| `crash.wall_400_kart` | energy unaccounted for | 0.0272 % | -2 to 2 |
| `crash.wall_400_kart` | crush | 1.21 m | reported only |
| `crash.closing_400_sedan` | closing speed left | -0.074 % | -10 to 25 |
| `crash.closing_400_sedan` | energy unaccounted for | -0.02 % | -2 to 2 |
| `crash.closing_400_pickup` | closing speed left | 6.55 % | -10 to 50 |
| `crash.closing_400_pickup` | energy unaccounted for | 0.0252 % | -2 to 2 |
| `crash.the_ground_stands_still_for_every_contact` | speed of the ground under skin | 1.9 × 10^-6 m/s | 0 to 2.0 × 10^-4 |
| `crash.the_ground_stands_still_for_every_contact` | speed of the ground under nodes | 0 m/s | 0 to 2.0 × 10^-4 |
| `crash.the_ground_stands_still_for_every_contact` | speed of the ground under members on edges | 6.7 × 10^-6 m/s | 0 to 2.0 × 10^-4 |
| `crash.the_ground_stands_still_for_every_contact` | speed of the ground under wheels | 0 m/s | 0 to 2.0 × 10^-4 |
| `crash.the_ground_stands_still_for_every_contact` | energy unaccounted for | 0.119 % | -2 to 2 |
<!-- end -->

## Damage that changes the driving

<!-- table: damage.tie_rod_bends_toe damage.broken_shaft_drives_nothing damage.holed_radiator_overheats damage.cut_tire_goes_flat damage.barrier_breaks_the_front_only damage.torn_off_parts_come_to_rest damage.scattered_parts_stay_on_fine_ground damage.mesh_follows -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `damage.tie_rod_bends_toe` | left toe before | 0.00854 deg | reported only |
| `damage.tie_rod_bends_toe` | left toe after | 0.956 deg | reported only |
| `damage.tie_rod_bends_toe` | toe changed by | 0.947 deg | 0.3 to 60 |
| `damage.tie_rod_bends_toe` | the other wheel by | 0.0205 deg | 0 to 5 |
| `damage.broken_shaft_drives_nothing` | speed without driveshafts | 4.1 × 10^-4 m/s | -0.05 to 0.05 |
| `damage.broken_shaft_drives_nothing` | speed with them | 4.95 m/s | reported only |
| `damage.holed_radiator_overheats` | coolant, sound | 84.8 C | reported only |
| `damage.holed_radiator_overheats` | coolant, holed | 157 C | reported only |
| `damage.holed_radiator_overheats` | engine health, sound | 1 | 1 |
| `damage.holed_radiator_overheats` | engine health, holed | 0.563 | 0 to 0.95 |
| `damage.cut_tire_goes_flat` | pressure left | 0 | 0 to 0.35 |
| `damage.cut_tire_goes_flat` | pressure of the others | 1.01 | 0.95 to 1.05 |
| `damage.barrier_breaks_the_front_only` | hole in the radiator | 0.998 | 0.2 to 1 |
| `damage.barrier_breaks_the_front_only` | rear doors | 0 | 0 |
| `damage.barrier_breaks_the_front_only` | drag area against new | 1.83 | 1.05 to 2.5 |
| `damage.torn_off_parts_come_to_rest` | panels torn off | 4 | 1 to 20 |
| `damage.torn_off_parts_come_to_rest` | fastest part after 20 s | 0 m/s | 0 to 0.05 |
| `damage.torn_off_parts_come_to_rest` | lowest part | -4.3 × 10^-5 m | -0.05 to 0.5 |
| `damage.scattered_parts_stay_on_fine_ground` | cells of | 2 m | reported only |
| `damage.scattered_parts_stay_on_fine_ground` | lowest part of the cars | -0.00593 m | -0.06 to 0.5 |
| `damage.scattered_parts_stay_on_fine_ground` | farthest part from its car | 76.6 m | 10 to 150 |
| `damage.scattered_parts_stay_on_fine_ground` | cells of | 0.4 m | reported only |
| `damage.scattered_parts_stay_on_fine_ground` | lowest part of the cars | -0.00573 m | -0.06 to 0.5 |
| `damage.scattered_parts_stay_on_fine_ground` | farthest part from its car | 75 m | 10 to 150 |
| `damage.mesh_follows` | undamaged: largest shift of a vertex | 0.02 mm | 0 to 0.5 |
| `damage.mesh_follows` | nose pushed back | 0.421 m | 0.25 to 0.85 |
| `damage.mesh_follows` | tail moved | 2.5 × 10^-4 m | 0 to 0.03 |
| `damage.mesh_follows` | normals off unit length | 1.8 × 10^-7 | 0 to 0.001 |
<!-- end -->

## Tires

The model is a brush of three ribs and eight cells each on a carcass with its own mass-less deflection (`core/src/tire.cpp` names its sources). It is
compared with measured stiffness, relaxation length and peak friction (reference-data.md, sections 4.1 to 4.5).

<!-- table: tire.* -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `tire.load_sensitivity` | peak drop 2 to 6 kN | 0.0827 fraction | 0.03 to 0.25 |
| `tire.load_is_the_slope_of_the_stored_energy` | flat ground: load | 6.5 × 10^-4 % | 0 to 1 |
| `tire.load_is_the_slope_of_the_stored_energy` | flat ground: moment / (load x radius) | 0.00707 % | 0 to 1 |
| `tire.load_is_the_slope_of_the_stored_energy` | probed ground: load | 6.53 % | 0 to 8 |
| `tire.load_is_the_slope_of_the_stored_energy` | probed ground: moment / (load x radius) | 4.42 % | 0 to 6 |
| `tire.combined_slip_comes_out_of_the_patch` | combined force limit | 0.997 F/Fz | 0.8 to 1.15 |
| `tire.combined_slip_comes_out_of_the_patch` | lateral left at 20% braking slip | 0.34 | 0.1 to 0.6 |
| `tire.combined_slip_comes_out_of_the_patch` | slide direction error | 0 deg | 0 to 6 |
| `tire.a_burnout_heats_the_tread_first_and_wears_it` | tread after 5 s of burnout at 25 m/s | 140 C | 110 to 200 |
| `tire.a_burnout_heats_the_tread_first_and_wears_it` | carcass after 5 s | 28.5 C | 25.1 to 45 |
| `tire.a_burnout_heats_the_tread_first_and_wears_it` | rubber lost | 0.0198 mm | 0.005 to 0.3 |
| `tire.a_burnout_heats_the_tread_first_and_wears_it` | carcass after 10 min at 144 km/h | 71.1 C | 45 to 110 |
| `tire.a_burnout_heats_the_tread_first_and_wears_it` | pressure hot / cold (absolute) | 1.000 | 0.980 to 1.020 |
| `tire.a_burnout_heats_the_tread_first_and_wears_it` | wear of that drive | 0.732 mm per 1000 km | 0.2 to 10 |
| `tire.aquaplaning_comes_with_speed_depth_and_wear` | critical speed | 96.3 km/h | reported only |
| `tire.aquaplaning_comes_with_speed_depth_and_wear` | 1 mm of water, 100 over 40 km/h | 0.812 | 0.75 to 1 |
| `tire.aquaplaning_comes_with_speed_depth_and_wear` | 8 mm, 60 km/h over the thin film | 0.603 | 0.3 to 0.9 |
| `tire.aquaplaning_comes_with_speed_depth_and_wear` | 8 mm, at the critical speed | 0.0812 | 0.05 to 0.2 |
| `tire.aquaplaning_comes_with_speed_depth_and_wear` | 3 mm at 80 km/h: worn over new | 0.122 | 0.05 to 0.75 |
| `tire.relaxation_and_camber` | relaxation length | 0.5 m | 0.2 to 0.9 |
| `tire.relaxation_and_camber` | camber thrust coefficient | 0.9 1/rad | 0.5 to 1.8 |
| `tire.all_slip_power_reaches_heat_and_wear` | 0.5 deg, slip -0.20: 18680 W, share accounted for | 1.00 | 0.95 to 1.05 |
| `tire.all_slip_power_reaches_heat_and_wear` | 0.5 deg, slip 0.00: 145 W, share accounted for | 1.00 | 0.95 to 1.05 |
| `tire.all_slip_power_reaches_heat_and_wear` | 0.5 deg, slip 0.02: 962 W, share accounted for | 1.00 | 0.95 to 1.05 |
| `tire.all_slip_power_reaches_heat_and_wear` | 2.0 deg, slip -0.20: 18906 W, share accounted for | 1.00 | 0.95 to 1.05 |
| `tire.all_slip_power_reaches_heat_and_wear` | 2.0 deg, slip 0.00: 2143 W, share accounted for | 1.00 | 0.95 to 1.05 |
| `tire.all_slip_power_reaches_heat_and_wear` | 2.0 deg, slip 0.02: 2764 W, share accounted for | 1.00 | 0.95 to 1.05 |
| `tire.all_slip_power_reaches_heat_and_wear` | 6.0 deg, slip -0.20: 20720 W, share accounted for | 1.00 | 0.95 to 1.05 |
| `tire.all_slip_power_reaches_heat_and_wear` | 6.0 deg, slip 0.00: 10026 W, share accounted for | 1.00 | 0.95 to 1.05 |
| `tire.all_slip_power_reaches_heat_and_wear` | 6.0 deg, slip 0.02: 10185 W, share accounted for | 1.00 | 0.95 to 1.05 |
| `tire.all_slip_power_reaches_heat_and_wear` | 12.0 deg, slip -0.20: 25741 W, share accounted for | 1.00 | 0.95 to 1.05 |
| `tire.all_slip_power_reaches_heat_and_wear` | 12.0 deg, slip 0.00: 19324 W, share accounted for | 1.00 | 0.95 to 1.05 |
| `tire.all_slip_power_reaches_heat_and_wear` | 12.0 deg, slip 0.02: 19401 W, share accounted for | 1.00 | 0.95 to 1.05 |
| `tire.puncture_debeading_and_worn_through` | time to go flat | 2.68 s | 0.5 to 30 |
| `tire.puncture_debeading_and_worn_through` | burnout until the tire bursts | 151 s | 10 to 300 |
| `tire.stiffness_and_peak_are_in_the_published_range` | cornering stiffness per load | 19.1 1/rad | 12 to 30 |
| `tire.stiffness_and_peak_are_in_the_published_range` | peak lateral | 0.991 Fy/Fz | 0.85 to 1.15 |
| `tire.stiffness_and_peak_are_in_the_published_range` | peak slip angle | 7 deg | 4 to 10 |
| `tire.stiffness_and_peak_are_in_the_published_range` | sliding over peak | 0.897 | 0.7 to 0.95 |
| `tire.stiffness_and_peak_are_in_the_published_range` | width of the 90% grip band | 19.5 deg | 6 to 30 |
| `tire.steady_force_does_not_depend_on_the_step` | steady force 100 to 3200Hz | 0.216 % | 0 to 0.5 |
<!-- end -->

### Heat, brakes and electronics

Bounds are what physics asks for (all energy of the stops is in the discs, tires, air and engine) or ordinary experience; there is no single published car behind them.

<!-- table: brakes.* assists.* -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `brakes.repeated_stops_heat_the_discs_until_they_fade` | share of the first stop's energy in the discs | 0.898 | 0.6 to 0.97 |
| `brakes.repeated_stops_heat_the_discs_until_they_fade` | front discs after one stop | 188 C | 130 to 420 |
| `brakes.repeated_stops_heat_the_discs_until_they_fade` | front discs after ten stops | 619 C | 450 to 900 |
| `brakes.repeated_stops_heat_the_discs_until_they_fade` | deceleration of the tenth stop / of the first | 0.809 | 0.4 to 0.93 |
| `brakes.repeated_stops_heat_the_discs_until_they_fade` | cooled by two minutes of driving | 0.635 | 0.3 to 0.8 |
| `assists.abs_keeps_the_wheels_turning_and_the_car_steerable` | dry | 0 | reported only |
| `assists.abs_keeps_the_wheels_turning_and_the_car_steerable` | time the wheels stood still with ABS | 0 s | 0 to 0.05 |
| `assists.abs_keeps_the_wheels_turning_and_the_car_steerable` | time they stood still without | 1.86 s | 0.5 to 20 |
| `assists.abs_keeps_the_wheels_turning_and_the_car_steerable` | moved aside with ABS | 7.53 m | 2 to 40 |
| `assists.abs_keeps_the_wheels_turning_and_the_car_steerable` | moved aside without / with | 0.0117 | 0 to 0.5 |
| `assists.abs_keeps_the_wheels_turning_and_the_car_steerable` | wet | 0 | reported only |
| `assists.abs_keeps_the_wheels_turning_and_the_car_steerable` | time the wheels stood still with ABS | 0 s | 0 to 0.05 |
| `assists.abs_keeps_the_wheels_turning_and_the_car_steerable` | time they stood still without | 3.83 s | 0.5 to 20 |
| `assists.abs_keeps_the_wheels_turning_and_the_car_steerable` | moved aside with ABS | 17.5 m | 2 to 40 |
| `assists.abs_keeps_the_wheels_turning_and_the_car_steerable` | moved aside without / with | 0.00874 | 0 to 0.5 |
| `assists.traction_control_limits_the_spin_and_stability_control_the_slide` | mean wheelspin in the wet without | 6.94 m/s | 3 to 40 |
| `assists.traction_control_limits_the_spin_and_stability_control_the_slide` | with / without | 0.202 | 0 to 0.35 |
| `assists.traction_control_limits_the_spin_and_stability_control_the_slide` | distance after 4 s with / without | 1.19 | 1 to 2.5 |
| `assists.traction_control_limits_the_spin_and_stability_control_the_slide` | largest slide without stability control | 134 deg | 25 to 180 |
| `assists.traction_control_limits_the_spin_and_stability_control_the_slide` | with | 7.21 deg | 0 to 12 |
<!-- end -->

### Soft ground

First a wheel without tread and carcass, which has to become the rigid wheel of the textbook (Wong, *Theory of Ground Vehicles*; soils in reference-data.md, section 5), then whole cars.

<!-- table: soil.* -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `soil.less_air_sinks_less` | rut at 0.8 bar / at 2.3 bar | 0.86 | 0.2 to 0.9 |
| `soil.less_air_sinks_less` | resistance at 0.8 bar / at 2.3 bar | 0.765 | 0.2 to 0.9 |
| `soil.a_slab_of_mud_may_lie_on_a_road_or_level_with_it` | deepest rut | 80.1 mm | 20 to 160 |
| `soil.a_slab_of_mud_may_lie_on_a_road_or_level_with_it` | deepest rut | 79.2 mm | 20 to 160 |
| `soil.a_slab_of_mud_may_lie_on_a_road_or_level_with_it` | deepest rut | 64.9 mm | 20 to 160 |
| `soil.a_slab_of_mud_may_lie_on_a_road_or_level_with_it` | deepest rut | 80.1 mm | 20 to 160 |
| `soil.a_slab_of_mud_may_lie_on_a_road_or_level_with_it` | deepest rut | 79.2 mm | 20 to 160 |
| `soil.a_slab_of_mud_may_lie_on_a_road_or_level_with_it` | deepest rut | 64.9 mm | 20 to 160 |
| `soil.a_slab_of_mud_may_lie_on_a_road_or_level_with_it` | way it rolls, level / 2 mm up | 1.000 | 0.970 to 1.030 |
| `soil.a_slab_of_mud_may_lie_on_a_road_or_level_with_it` | way it rolls, level / 5 cm up | 1 | 0.8 to 1.2 |
| `soil.a_slab_of_mud_may_lie_on_a_road_or_level_with_it` | the other order | 1.0000 | 0.9990 to 1.0010 |
| `soil.old_ruts_make_room` | a parked car moved | 0.222 mm | 0 to 1 |
| `soil.traction_follows_the_shear_strength` | thrust in sand at 10 % slip / theory | 0.972 | 0.85 to 1.1 |
| `soil.traction_follows_the_shear_strength` | thrust in sand at 30 % slip / theory | 1.09 | 0.85 to 1.1 |
| `soil.traction_follows_the_shear_strength` | thrust in sand at 60 % slip / theory | 1.07 | 0.85 to 1.1 |
| `soil.traction_follows_the_shear_strength` | thrust in sand at 90 % slip / theory | 1.05 | 0.85 to 1.1 |
| `soil.the_energy_goes_into_the_ground` | speed after 4 s | 9.28 m/s | reported only |
| `soil.the_energy_goes_into_the_ground` | kinetic energy lost that is not accounted for | 2.9 × 10^-5 | 0 to 0.02 |
| `soil.the_energy_goes_into_the_ground` | share that went into the ground | 0.758 | 0.6 to 1 |
| `soil.a_hard_wheel_sinks_as_bekker_says` | sinkage in sand / theory | 0.941 | 0.9 to 1.10 |
| `soil.a_hard_wheel_sinks_as_bekker_says` | resistance in sand / theory | 0.861 | 0.75 to 1.15 |
| `soil.a_hard_wheel_sinks_as_bekker_says` | sinkage in sand | 66.6 mm | reported only |
| `soil.a_hard_wheel_sinks_as_bekker_says` | sinkage in mud / theory | 0.926 | 0.9 to 1.10 |
| `soil.a_hard_wheel_sinks_as_bekker_says` | resistance in mud / theory | 0.827 | 0.75 to 1.15 |
| `soil.a_hard_wheel_sinks_as_bekker_says` | sinkage in mud | 58.1 mm | reported only |
| `soil.a_hard_wheel_sinks_as_bekker_says` | sinkage in snow / theory | 0.983 | 0.9 to 1.10 |
| `soil.a_hard_wheel_sinks_as_bekker_says` | resistance in snow / theory | 0.981 | 0.75 to 1.15 |
| `soil.a_hard_wheel_sinks_as_bekker_says` | sinkage in snow | 210 mm | reported only |
| `soil.a_spinning_wheel_digs_in_and_a_locked_one_pushes_a_heap` | deeper after 2 s of spinning | 37.9 mm | 30 to 200 |
| `soil.a_spinning_wheel_digs_in_and_a_locked_one_pushes_a_heap` | heap behind it | 33.6 mm | 10 to 250 |
| `soil.a_spinning_wheel_digs_in_and_a_locked_one_pushes_a_heap` | heap in front of a locked wheel | 44.5 mm | 10 to 250 |
| `soil.a_spinning_wheel_digs_in_and_a_locked_one_pushes_a_heap` | drag of a locked wheel / load | 0.75 | 0.6 to 1.4 |
| `soil.the_step_does_not_matter` | rolls into sand at 43 km/h and stops after | 43.6 m | reported only |
| `soil.the_step_does_not_matter` | change of the way at half the step | 0.0162 | 0 to 0.03 |
| `soil.rolling_resistance_and_ruts` | car tire in sand, resistance / load | 0.196 | 0.12 to 0.35 |
| `soil.rolling_resistance_and_ruts` | rut | 75.2 mm | 20 to 140 |
| `soil.rolling_resistance_and_ruts` | second time / first time | 0.497 | 0 to 0.5 |
| `soil.rolling_resistance_and_ruts` | second rut / first rut | 1.25 | 1 to 1.35 |
| `soil.rolling_resistance_and_ruts` | wall beside the rut | 35.3 mm | 2 to 60 |
| `soil.a_car_stands_in_it_and_falls_asleep` | moved in 10 s | 0 mm | 0 to 0.5 |
| `soil.a_car_stands_in_it_and_falls_asleep` | sunk | 27.1 mm | 5 to 250 |
| `soil.a_car_stands_in_it_and_falls_asleep` | moved in 10 s | 0 mm | 0 to 0.5 |
| `soil.a_car_stands_in_it_and_falls_asleep` | sunk | 61.8 mm | 5 to 250 |
| `soil.a_car_stands_in_it_and_falls_asleep` | moved in 10 s | 0.0159 mm | 0 to 0.5 |
| `soil.a_car_stands_in_it_and_falls_asleep` | sunk | 121 mm | 5 to 250 |
| `soil.ruts_are_part_of_the_state` | snapshot with ruts | 598 KB | reported only |
<!-- end -->

### Surfaces

| Surface | Source of the friction values |
|---|---|
| Dry and wet asphalt, concrete, gravel, earth, packed snow, ice | Wong, *Theory of Ground Vehicles*, 2nd ed., p. 26, [as quoted here](https://hpwizard.com/tire-friction-coefficient.html), given relative to a tire of peak friction 1 on dry asphalt |
| Sinking in sand, mud and snow | Bekker-Wong pressure-sinkage and Janosi-Hanamoto shear; sand from [PoliTo 16627, table 2.1](https://webthesis.biblio.polito.it/16627/1/tesi.pdf), mud between clayey soil there and "heavy clay WES 40" of [arXiv 2506.22579, table A2](https://arxiv.org/pdf/2506.22579), snow from [Lines et al. 2021](https://par.nsf.gov/servlets/purl/10304353) |
| Grass, rumble strip, metal | Estimated. No source was found |

The numbers in use are in `core/src/world.cpp`. Friction of loose snow and of the cohesion of snow are estimates too.

## Powertrain

Every part against what defines it: a rev limiter against its red line, a converter against its stall speed and torque ratio, differentials against the share of torque they are built to give, a motor against its
power limit.

<!-- table: powertrain.* -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `powertrain.a_missed_shift_ruins_the_engine` | engine speed / redline | 1.55 | 1.2 to 1.9 |
| `powertrain.a_missed_shift_ruins_the_engine` | health left | 0 | 0 to 0.95 |
| `powertrain.electric_drive_gives_back_what_it_can` | torque at low speed | 310 Nm | 290 to 312 |
| `powertrain.electric_drive_gives_back_what_it_can` | most power | 150 kW | 140 to 152 |
| `powertrain.electric_drive_gives_back_what_it_can` | power at 144 km/h | 150 kW | 140 to 152 |
| `powertrain.electric_drive_gives_back_what_it_can` | energy back in the battery | 77.9 % | 45 to 85 |
| `powertrain.electric_drive_gives_back_what_it_can` | deceleration on lifting off | 0.254 g | 0.08 to 0.35 |
| `powertrain.electric_drive_gives_back_what_it_can` | stands still in the end | -3.8 × 10^-5 m/s | -0.02 to 0.05 |
| `powertrain.electric_drive_gives_back_what_it_can` | speed on an empty battery | 2.4 × 10^-5 m/s | -0.05 to 0.05 |
| `powertrain.a_gearbox_taken_out_of_drive_at_speed_lets_go_gently` | cvt, into neutral: slowest driven wheel / road | 0.995 | 0.970 to 1.010 |
| `powertrain.a_gearbox_taken_out_of_drive_at_speed_lets_go_gently` | cvt, into neutral: strongest braking | 0.0826 g | 0 to 0.15 |
| `powertrain.a_gearbox_taken_out_of_drive_at_speed_lets_go_gently` | cvt, into reverse: slowest driven wheel / road | 0.995 | 0.970 to 1.010 |
| `powertrain.a_gearbox_taken_out_of_drive_at_speed_lets_go_gently` | cvt, into reverse: strongest braking | 0.0826 g | 0 to 0.15 |
| `powertrain.a_gearbox_taken_out_of_drive_at_speed_lets_go_gently` | automatic, into neutral: slowest driven wheel / road | 0.999 | 0.970 to 1.010 |
| `powertrain.a_gearbox_taken_out_of_drive_at_speed_lets_go_gently` | automatic, into neutral: strongest braking | 0.0655 g | 0 to 0.15 |
| `powertrain.a_gearbox_taken_out_of_drive_at_speed_lets_go_gently` | automatic, into reverse: slowest driven wheel / road | 0.999 | 0.970 to 1.010 |
| `powertrain.a_gearbox_taken_out_of_drive_at_speed_lets_go_gently` | automatic, into reverse: strongest braking | 0.0655 g | 0 to 0.15 |
| `powertrain.a_gearbox_taken_out_of_drive_at_speed_lets_go_gently` | dual-clutch, into neutral: slowest driven wheel / road | 0.996 | 0.970 to 1.010 |
| `powertrain.a_gearbox_taken_out_of_drive_at_speed_lets_go_gently` | dual-clutch, into neutral: strongest braking | 0.0778 g | 0 to 0.15 |
| `powertrain.a_gearbox_taken_out_of_drive_at_speed_lets_go_gently` | dual-clutch, into reverse: slowest driven wheel / road | 0.996 | 0.970 to 1.010 |
| `powertrain.a_gearbox_taken_out_of_drive_at_speed_lets_go_gently` | dual-clutch, into reverse: strongest braking | 0.0778 g | 0 to 0.15 |
| `powertrain.a_gearbox_taken_out_of_drive_at_speed_lets_go_gently` | manual, into neutral: slowest driven wheel / road | 0.994 | 0.970 to 1.010 |
| `powertrain.a_gearbox_taken_out_of_drive_at_speed_lets_go_gently` | manual, into neutral: strongest braking | 0.0873 g | 0 to 0.15 |
| `powertrain.a_gearbox_taken_out_of_drive_at_speed_lets_go_gently` | manual, into reverse: slowest driven wheel / road | 0.994 | 0.970 to 1.010 |
| `powertrain.a_gearbox_taken_out_of_drive_at_speed_lets_go_gently` | manual, into reverse: strongest braking | 0.0873 g | 0 to 0.15 |
| `powertrain.a_turbo_keeps_its_driver_waiting` | 90 % of the torque after, with turbo | 0.707 s | 0.3 to 2 |
| `powertrain.a_turbo_keeps_its_driver_waiting` | without | 0.0625 s | 0 to 0.3 |
| `powertrain.a_turbo_keeps_its_driver_waiting` | torque after 3 s | 230 Nm | reported only |
| `powertrain.a_hybrid_helps_and_recovers` | 0-100 km/h without the motor | 12.7 s | reported only |
| `powertrain.a_hybrid_helps_and_recovers` | time with / without the motor | 0.523 | 0.5 to 0.85 |
| `powertrain.differentials_share_the_torque_as_they_should` | open: dry / icy side | 0.979 | reported only |
| `powertrain.differentials_share_the_torque_as_they_should` | open: speed after 2 s | 0.745 m/s | reported only |
| `powertrain.differentials_share_the_torque_as_they_should` | clutch: dry / icy side | 9.29 | reported only |
| `powertrain.differentials_share_the_torque_as_they_should` | clutch: speed after 2 s | 4 m/s | reported only |
| `powertrain.differentials_share_the_torque_as_they_should` | helical: dry / icy side | 2.88 | reported only |
| `powertrain.differentials_share_the_torque_as_they_should` | helical: speed after 2 s | 1.71 m/s | reported only |
| `powertrain.differentials_share_the_torque_as_they_should` | viscous: dry / icy side | 12.3 | reported only |
| `powertrain.differentials_share_the_torque_as_they_should` | viscous: speed after 2 s | 4.14 m/s | reported only |
| `powertrain.differentials_share_the_torque_as_they_should` | locked: dry / icy side | 12.3 | reported only |
| `powertrain.differentials_share_the_torque_as_they_should` | locked: speed after 2 s | 4.06 m/s | reported only |
| `powertrain.differentials_share_the_torque_as_they_should` | open: dry / icy side | 0.979 | 0.9 to 1.35 |
| `powertrain.differentials_share_the_torque_as_they_should` | helical: dry / icy side | 2.88 | 1.5 to 3.2 |
| `powertrain.differentials_share_the_torque_as_they_should` | locked: dry / icy side | 12.3 | 4 to 30 |
| `powertrain.differentials_share_the_torque_as_they_should` | spin of the icy wheel, locked / open | 0.279 | 0 to 0.7 |
| `powertrain.shafts_wind_up_and_the_car_surges` | twist of the half shafts | 4.66 deg | 0.5 to 12 |
| `powertrain.shafts_wind_up_and_the_car_surges` | surging | 5.13 Hz | 2 to 14 |
| `powertrain.shafts_wind_up_and_the_car_surges` | overshoot | 1.47 | 1.02 to 1.9 |
| `powertrain.engine_idles_stalls_restarts_and_meets_its_limiter` | idle | 812 rpm | 760 to 840 |
| `powertrain.engine_idles_stalls_restarts_and_meets_its_limiter` | fastest on the limiter / redline | 1.014 | 1.000 to 1.050 |
| `powertrain.engine_idles_stalls_restarts_and_meets_its_limiter` | slowest on the limiter / redline | 1.00 | 0.90 to 1.02 |
| `powertrain.engine_idles_stalls_restarts_and_meets_its_limiter` | idle after the restart | 812 rpm | 600 to 1100 |
| `powertrain.a_torque_converter_stalls_and_locks_up` | creeps at idle | 1.89 m/s | 0.5 to 3.5 |
| `powertrain.a_torque_converter_stalls_and_locks_up` | stall speed | 2250 rpm | 1900 to 2900 |
| `powertrain.a_torque_converter_stalls_and_locks_up` | output / engine torque at stall | 1.9 | 1.6 to 2.1 |
| `powertrain.a_torque_converter_stalls_and_locks_up` | slip at a steady speed | -5.4 × 10^-5 % | -0.5 to 0.5 |
| `powertrain.a_centre_clutch_finds_the_grip` | front-wheel drive with its front wheels on ice | 0.396 m/s after 1 s | reported only |
| `powertrain.a_centre_clutch_finds_the_grip` | four-wheel / front-wheel drive | 2.65 | 2 to 30 |
<!-- end -->

## Suspension rates and input

Ride frequencies, bump stops and anti-roll bars against the numbers in the vehicle file; the input layer against the grip of the tires (a held key should corner near the limit without spinning) and, for the motorcycle, against the lean
that weight and centrifugal force ask for.

<!-- table: suspension.* input.* flex.motorcycle_frame -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `suspension.anti_roll_bars_carry_their_share` | roll stiffness without bars | 59400 N m/rad | reported only |
| `suspension.anti_roll_bars_carry_their_share` | what two bars of 20 kN/m add, over k t^2 | 0.932 | 0.85 to 1.15 |
| `suspension.rides_at_the_frequency_it_is_given` | double-wishbone | 1.42 Hz | 1.33 to 1.50 |
| `suspension.rides_at_the_frequency_it_is_given` | macpherson | 1.48 Hz | 1.33 to 1.50 |
| `suspension.rides_at_the_frequency_it_is_given` | multilink | 1.43 Hz | 1.33 to 1.50 |
| `suspension.rides_at_the_frequency_it_is_given` | trailing-arm | 1.42 Hz | 1.33 to 1.50 |
| `suspension.rides_at_the_frequency_it_is_given` | torsion-beam | 1.42 Hz | 1.33 to 1.50 |
| `suspension.rides_at_the_frequency_it_is_given` | solid-links | 1.41 Hz | 1.33 to 1.50 |
| `suspension.rides_at_the_frequency_it_is_given` | solid-leaf | 1.41 Hz | 1.33 to 1.50 |
| `suspension.bump_stops_end_the_travel` | compression beyond the free travel | 38.7 mm | 2 to 60 |
| `suspension.bump_stops_end_the_travel` | largest acceleration | 4.35 g | reported only |
| `suspension.bump_stops_end_the_travel` | comes to rest | 0.492 mm/s | 0 to 1 |
| `input.a_held_key_corners_near_the_limit` | key at 50 km/h: cornering | 0.951 g | 0.7 to 1 |
| `input.a_held_key_corners_near_the_limit` | key at 50 km/h: time to 0.6 g | 0.162 s | 0.05 to 0.75 |
| `input.a_held_key_corners_near_the_limit` | key at 50 km/h: largest slip angle | 2.85 deg | 0 to 9 |
| `input.a_held_key_corners_near_the_limit` | stick at 50 km/h: cornering | 0.951 g | 0.7 to 1 |
| `input.a_held_key_corners_near_the_limit` | stick at 50 km/h: time to 0.6 g | 0.145 s | 0.05 to 0.75 |
| `input.a_held_key_corners_near_the_limit` | stick at 50 km/h: largest slip angle | 3.03 deg | 0 to 9 |
| `input.a_held_key_corners_near_the_limit` | key at 100 km/h: cornering | 0.944 g | 0.7 to 1 |
| `input.a_held_key_corners_near_the_limit` | key at 100 km/h: time to 0.6 g | 0.162 s | 0.05 to 0.75 |
| `input.a_held_key_corners_near_the_limit` | key at 100 km/h: largest slip angle | 6.26 deg | 0 to 9 |
| `input.a_held_key_corners_near_the_limit` | stick at 100 km/h: cornering | 0.944 g | 0.7 to 1 |
| `input.a_held_key_corners_near_the_limit` | stick at 100 km/h: time to 0.6 g | 0.145 s | 0.05 to 0.75 |
| `input.a_held_key_corners_near_the_limit` | stick at 100 km/h: largest slip angle | 6.49 deg | 0 to 9 |
| `input.a_held_key_corners_near_the_limit` | key at 160 km/h: cornering | 0.899 g | 0.7 to 1 |
| `input.a_held_key_corners_near_the_limit` | key at 160 km/h: time to 0.6 g | 0.172 s | 0.05 to 0.75 |
| `input.a_held_key_corners_near_the_limit` | key at 160 km/h: largest slip angle | 8.59 deg | 0 to 9 |
| `input.a_held_key_corners_near_the_limit` | stick at 160 km/h: cornering | 0.899 g | 0.7 to 1 |
| `input.a_held_key_corners_near_the_limit` | stick at 160 km/h: time to 0.6 g | 0.153 s | 0.05 to 0.75 |
| `input.a_held_key_corners_near_the_limit` | stick at 160 km/h: largest slip angle | 8.8 deg | 0 to 9 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | 40 km/h, left: lean | 22.1 deg | 15 to 55 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | 40 km/h, left: lean over what the corner asks | 1.16 | 1 to 1.25 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | upright again | 0.00185 deg | 0 to 1 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | 40 km/h, right: lean | 22.1 deg | 15 to 55 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | 40 km/h, right: lean over what the corner asks | 1.16 | 1 to 1.25 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | upright again | 0.00185 deg | 0 to 1 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | 80 km/h, left: lean | 22.4 deg | 15 to 55 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | 80 km/h, left: lean over what the corner asks | 1.16 | 1 to 1.25 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | upright again | 0.00295 deg | 0 to 1 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | 80 km/h, right: lean | 22.4 deg | 15 to 55 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | 80 km/h, right: lean over what the corner asks | 1.16 | 1 to 1.25 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | upright again | 0.00303 deg | 0 to 1 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | 130 km/h, left: lean | 22 deg | 15 to 55 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | 130 km/h, left: lean over what the corner asks | 1.16 | 1 to 1.25 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | upright again | 0.00504 deg | 0 to 1 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | 130 km/h, right: lean | 22 deg | 15 to 55 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | 130 km/h, right: lean over what the corner asks | 1.16 | 1 to 1.25 |
| `input.a_rider_leans_as_far_as_the_corner_asks` | upright again | 0.00496 deg | 0 to 1 |
| `input.a_fallen_bike_stays_down` | lies at | 85.5 deg | 50 to 100 |
| `input.a_fallen_bike_stays_down` | speed after 8 s of full throttle | 0.0013 m/s | 0 to 1 |
| `input.a_fallen_bike_stays_down` | set up again, lean | 3.5 × 10^-6 deg | 0 to 2 |
| `input.a_slide_can_be_caught` | largest slide with help | 15.2 deg | 10 to 35 |
| `input.a_slide_can_be_caught` | slide left after 4 s with help | 8.0 × 10^-4 deg | 0 to 2 |
| `input.a_slide_can_be_caught` | largest slide without | 41.5 deg | reported only |
| `input.the_brake_turns_into_reverse_and_back` | backing up | 43.8 km/h | 5 to 70 |
| `input.the_brake_turns_into_reverse_and_back` | going forward again | 26.8 km/h | 5 to 80 |
| `input.the_brake_turns_into_reverse_and_back` | speed with the aid off | 0.0157 mm/s | 0 to 1 |
| `input.the_brake_turns_into_reverse_and_back` | backing up | 56.2 km/h | 5 to 70 |
| `input.the_brake_turns_into_reverse_and_back` | going forward again | 30.5 km/h | 5 to 80 |
| `input.the_brake_turns_into_reverse_and_back` | speed with the aid off | 0.00343 mm/s | 0 to 1 |
| `flex.motorcycle_frame` | stiffness of the steering head against twist | 84.6 kN m/rad | 30 to 200 |
| `flex.motorcycle_frame` | lowest vibration | 14.5 Hz | 10 to 60 |
| `flex.motorcycle_frame` | steady give covered by the modes | 1 | 0.6 to 1 |
<!-- end -->

## World and host

<!-- table: world.balls_and_drums_are_struck_like_crates world.bodies_come_and_go world.wind_pushes_the_car world.a_body_has_the_friction_the_host_gives_it sim.slipstream capi.a_car_and_a_host_crate_push_each_other -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `world.balls_and_drums_are_struck_like_crates` | box: its speed / the car's before | 0.638 | 0.45 to 0.75 |
| `world.balls_and_drums_are_struck_like_crates` | box: momentum after / before | 1.005 | 0.980 to 1.020 |
| `world.balls_and_drums_are_struck_like_crates` | ball: its speed / the car's before | 0.558 | 0.45 to 0.75 |
| `world.balls_and_drums_are_struck_like_crates` | ball: momentum after / before | 1.008 | 0.980 to 1.020 |
| `world.balls_and_drums_are_struck_like_crates` | drum: its speed / the car's before | 0.623 | 0.45 to 0.75 |
| `world.balls_and_drums_are_struck_like_crates` | drum: momentum after / before | 0.996 | 0.980 to 1.020 |
| `world.bodies_come_and_go` | stands at | 1.000 m | 0.970 to 1.010 |
| `world.bodies_come_and_go` | ray to the slab | 0.4000 m | 0.3990 to 0.4010 |
| `world.bodies_come_and_go` | ray to the ground | 3.0000 m | 2.9990 to 3.0010 |
| `world.bodies_come_and_go` | stands at without it | 0.00899 m | -0.05 to 0.02 |
| `world.wind_pushes_the_car` | drag area from the difference | 0.596 m^2 | 0.45 to 0.85 |
| `world.wind_pushes_the_car` | side force coefficient x area | 6.06 m^2 | 4 to 6.5 |
| `world.wind_pushes_the_car` | drift in 10 s | 0.00945 mm | 0 to 1 |
| `world.a_body_has_the_friction_the_host_gives_it` | what it stands on pushes with / its weight | 1.000 | 0.980 to 1.020 |
| `world.a_body_has_the_friction_the_host_gives_it` | deceleration / g, friction 0.2 | 0.201 | 0.17 to 0.24 |
| `world.a_body_has_the_friction_the_host_gives_it` | what it stands on pushes with / its weight | 1.000 | 0.980 to 1.020 |
| `world.a_body_has_the_friction_the_host_gives_it` | deceleration / g, friction 0.6 | 0.603 | 0.51 to 0.72 |
| `world.a_body_has_the_friction_the_host_gives_it` | what it stands on pushes with / its weight | 1.000 | 0.980 to 1.020 |
| `world.a_body_has_the_friction_the_host_gives_it` | deceleration / g, friction 0.0 | 0.429 | 0.383 to 0.54 |
| `sim.slipstream` | half a length behind | 0.212 less drag | 0.2 to 0.35 |
| `sim.slipstream` | one length behind | 0.151 less drag | 0.12 to 0.28 |
| `sim.slipstream` | ten lengths behind | 0.00859 less drag | 0.002 to 0.08 |
| `sim.slipstream` | beside its lane | 0 less drag | -0.01 to 0.01 |
| `sim.slipstream` | half a length behind a truck | 0.508 less drag | 0.4 to 0.9 |
| `capi.a_car_and_a_host_crate_push_each_other` | crate speed | 8.49 m/s | 3 to 12 |
| `capi.a_car_and_a_host_crate_push_each_other` | momentum after push | 1.02 of start | 0.9 to 1.08 |
<!-- end -->

## Trailers

The sway test follows ISO 9815 (a steering pulse at speed, damping ratio of the angle in the coupling).

<!-- table: trailer.drive_semi trailer.drive_caravan trailer.uncouple_and_couple trailer.an_overloaded_coupling_tears -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `trailer.drive_semi` | time to speed | 30 s | reported only |
| `trailer.drive_semi` | damping ratio of the sway | 0.677 | 0.05 to 1 |
| `trailer.drive_semi` | angle left after a lane change | 0.00672 deg | 0 to 1 |
| `trailer.drive_semi` | deceleration | 0.66 g | 0.4 to 1 |
| `trailer.drive_semi` | angle while braking | 0.143 deg | 0 to 3 |
| `trailer.drive_semi` | stretch of the coupling | 3 mm | 0 to 12 |
| `trailer.drive_caravan` | time to speed | 11.8 s | reported only |
| `trailer.drive_caravan` | damping ratio of the sway | 0.113 | 0.05 to 1 |
| `trailer.drive_caravan` | angle left after a lane change | 0.305 deg | 0 to 1 |
| `trailer.drive_caravan` | deceleration | 0.812 g | 0.55 to 1 |
| `trailer.drive_caravan` | angle while braking | 0.746 deg | 0 to 3 |
| `trailer.drive_caravan` | stretch of the coupling | 0.573 mm | 0 to 12 |
| `trailer.uncouple_and_couple` | height it stands at | 11.3 mm | -40 to 20 |
| `trailer.uncouple_and_couple` | how far the trailer moved | 7.11 mm | 0 to 20 |
| `trailer.uncouple_and_couple` | tractor pulled out by | 9.55 m | reported only |
| `trailer.uncouple_and_couple` | stretch of the coupling | 2.95 mm | 0 to 12 |
| `trailer.an_overloaded_coupling_tears` | force at which it tore, over its strength | 1 | 0.9 to 1.15 |
| `trailer.an_overloaded_coupling_tears` | momentum gained | 1.2 × 10^-5 % | 0 to 0.1 |
| `trailer.an_overloaded_coupling_tears` | energy unaccounted for | 8.3 × 10^-5 % | -1 to 1 |
<!-- end -->

## Tracked vehicles

The `crawler` has the measures of an M113A3 carrier, 12.3 t with 205 kW. What is published for that ([inetres.com](https://inetres.com/gp/military/cv/inf/M113.html),
[FAS](https://man.fas.org/dod-101/sys/land/m113.htm)): 0-20 mph in 7.8 s, 0-35 mph in 27 s, 66 km/h, 8.2 to 12.2 m from 20 mph to rest, a grade of 60 %, a side slope of 30 %, a
wall of 0.61 m and a trench of 1.68 m. Turning resistance is held against the formula and the range of
[Milićević et al., FME Transactions 51 (2023), 451](https://simlab.mas.bg.ac.rs/_media/istrazivanje/fme/vol51/3/16_s._milicevic_et_al.pdf). From 20 to 35 mph the model is a fifth slower than the original, and in the
tighter turn it resists more than the formula says.

<!-- table: tracks.* -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `tracks.parks_on_a_30_percent_grade` | creep uphill | 0.0252 mm in 60 s | 0 to 1 |
| `tracks.parks_on_a_30_percent_grade` | creep downhill | 0.0143 mm in 60 s | 0 to 1 |
| `tracks.parks_on_a_30_percent_grade` | creep across | 0.0287 mm in 60 s | 0 to 1 |
| `tracks.resist_turning_as_measured` | turning resistance at 44 m | 0.288 | 0.138 to 0.299 |
| `tracks.resist_turning_as_measured` | turning resistance at 88 m | 0.15 | 0.0786 to 0.186 |
| `tracks.crash_books_balance` | barrier 40 km/h crush | 0.146 m | 0.1 to 0.6 |
| `tracks.crash_books_balance` | barrier energy unaccounted for | 0.405 % | -2 to 2 |
| `tracks.crash_books_balance` | carrier and sedan energy | 0.0312 % | -2 to 2 |
| `tracks.crash_books_balance` | sedan takes the damage | 0.986 | 0.7 to 1 |
| `tracks.road_test` | 0-20 mph | 7.16 s | 6 to 10.5 |
| `tracks.road_test` | 0-35 mph | 32.4 s | 20 to 36 |
| `tracks.road_test` | top speed | 68 km/h | 61 to 71 |
| `tracks.road_test` | sideways after 70 s | 0.00275 m per m | 0 to 0.005 |
| `tracks.road_test` | 20-0 mph | 7.77 m | 7.5 to 12.5 |
| `tracks.pivot_on_the_spot` | pivot turn | 0.527 rad/s | 0.35 to 0.8 |
| `tracks.pivot_on_the_spot` | drift while turning | 0.127 m/s | 0 to 0.4 |
| `tracks.pivot_on_the_spot` | turning after letting go | 0.00608 rad/s | 0 to 0.03 |
| `tracks.pivot_on_the_spot` | pivot with half the step | 0.00448 % | -3 to 3 |
| `tracks.shoes_for_the_host` | shoes a side | 68 | reported only |
| `tracks.shoes_for_the_host` | shoes slide over the ground | 0.108 mm per frame | 0 to 8 |
| `tracks.shoes_for_the_host` | closest shoes | 0.133 m | 0.1 to 0.16 |
| `tracks.shoes_for_the_host` | farthest shoes | 0.151 m | 0.14 to 0.18 |
| `tracks.climbs_60_percent` | creep on the foot brake at 60 percent | 1.36 mm in 6 s | 0 to 20 |
| `tracks.climbs_60_percent` | speed up 60 percent | 3.86 km/h | 2 to 12 |
| `tracks.climbs_60_percent` | slip down a 30 percent side slope | 0.0403 m per m | 0 to 0.1 |
| `tracks.sink_less_than_wheels` | sinks in mud | 0.0296 m | 0 to 0.12 |
| `tracks.sink_less_than_wheels` | truck over carrier | 5.35 | 1.5 to 20 |
| `tracks.stands_on_its_road_wheels` | load over weight | 1.0000 | 0.9990 to 1.0010 |
| `tracks.stands_on_its_road_wheels` | load on sprockets and idlers | 0 N | 0 to 1 |
| `tracks.stands_on_its_road_wheels` | least over most loaded wheel | 0.938 | 0.7 to 1 |
| `tracks.climbs_a_wall_and_crosses_a_trench` | time over a wall of 0.61 m | 13.8 s | 5 to 25 |
| `tracks.climbs_a_wall_and_crosses_a_trench` | energy taken by the wall | 2780 J | 0 to 10000 |
| `tracks.climbs_a_wall_and_crosses_a_trench` | nose into a trench of 1.68 m | 0.242 m | 0 to 0.45 |
| `tracks.climbs_a_wall_and_crosses_a_trench` | energy taken by the trench | 0 J | 0 to 1000 |
| `tracks.a_thrown_track_leaves_one_side_dead` | turns to the side without a track | 0.0922 rad/s | 0.05 to 2 |
<!-- end -->

## Convergence

*Halving the timestep changes key results by less than 3 %.* For the crash see `crash.barrier_timestep` above.

<!-- table: convergence.halving_the_timestep tire.steady_force_does_not_depend_on_the_step -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `convergence.halving_the_timestep` | 0-100 | 4.5 × 10^-4 relative | 0 to 0.03 |
| `convergence.halving_the_timestep` | 100-0 | 0.00725 relative | 0 to 0.03 |
| `convergence.halving_the_timestep` | skidpad | 1.9 × 10^-4 relative | 0 to 0.03 |
| `convergence.halving_the_timestep` | yaw rate | 2.7 × 10^-4 relative | 0 to 0.03 |
| `tire.steady_force_does_not_depend_on_the_step` | steady force 100 to 3200Hz | 0.216 % | 0 to 0.5 |
<!-- end -->

## Detail levels and sleep

<!-- table: detail.* flex.sag_is_kept_once flex.both_solvers_* rest.* -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `detail.levels_drive_alike` | sedan, standard: off after 4 s | 0.269 m of 85 | 0 to 0.5 |
| `detail.levels_drive_alike` | sedan, standard: heading | -0.0217 deg | -0.5 to 0.5 |
| `detail.levels_drive_alike` | sedan, traffic: off after 4 s | 0.312 m of 85 | 0 to 0.5 |
| `detail.levels_drive_alike` | sedan, traffic: heading | -0.0536 deg | -0.5 to 0.5 |
| `detail.levels_drive_alike` | pickup, standard: off after 4 s | 0.075 m of 85 | 0 to 0.5 |
| `detail.levels_drive_alike` | pickup, standard: heading | 0.0565 deg | -0.5 to 0.5 |
| `detail.levels_drive_alike` | pickup, traffic: off after 4 s | 0.0446 m of 85 | 0 to 0.5 |
| `detail.levels_drive_alike` | pickup, traffic: heading | 0.0237 deg | -0.5 to 0.5 |
| `detail.switching_shows_no_jump` | body, always in full | 0.05 mm | 0 to 0.5 |
| `detail.switching_shows_no_jump` | body, while switching | 0.392 mm | 0 to 1 |
| `detail.switching_shows_no_jump` | wheels, always in full | 0.0569 mm | 0 to 0.5 |
| `detail.switching_shows_no_jump` | wheels, while switching | 0.505 mm | 0 to 1 |
| `detail.traffic_crashes_in_full` | difference in crush | 4.17 mm | -30 to 30 |
| `detail.traffic_crashes_in_full` | energy unaccounted for | -0.18 % | -2 to 2 |
| `detail.pushes_reach_a_car_that_is_ahead` | full: speed / (F t / m) | 1.003 | 0.980 to 1.020 |
| `detail.pushes_reach_a_car_that_is_ahead` | standard: speed / (F t / m) | 1.003 | 0.980 to 1.020 |
| `detail.pushes_reach_a_car_that_is_ahead` | traffic: speed / (F t / m) | 1.002 | 0.980 to 1.020 |
| `flex.sag_is_kept_once` | sedan moved by | 0.481 mm | 0 to 2 |
| `flex.sag_is_kept_once` | sedan energy | 1.18 of what it was | 0.7 to 1.4 |
| `flex.sag_is_kept_once` | pickup moved by | 0.946 mm | 0 to 2 |
| `flex.sag_is_kept_once` | pickup energy | 1.07 of what it was | 0.7 to 1.4 |
| `flex.sag_is_kept_once` | truck moved by | 1.03 mm | 0 to 2 |
| `flex.sag_is_kept_once` | truck energy | 1.03 of what it was | 0.7 to 1.4 |
| `flex.both_solvers_ride_alike` | sedan pitch left after 1 s | 0.0406 of the first | 0 to 0.5 |
| `flex.both_solvers_ride_alike` | sedan largest difference | 0.442 % | 0 to 2 |
| `flex.both_solvers_ride_alike` | truck pitch left after 1 s | 0.0431 of the first | 0 to 0.5 |
| `flex.both_solvers_ride_alike` | truck largest difference | 0.0807 % | 0 to 2 |
| `flex.both_solvers_drive_alike` | distance after 4 s | 83.5 m | 60 to 120 |
| `flex.both_solvers_drive_alike` | difference along | 0.0404 m | -0.1 to 0.1 |
| `flex.both_solvers_drive_alike` | difference across | 0.0138 m | -0.1 to 0.1 |
| `flex.both_solvers_drive_alike` | difference in heading | 0.0557 deg | -0.3 to 0.3 |
| `rest.snapshot_while_asleep` | struck car has moved by | 3.75 m | 0.2 to 50 |
| `rest.parked_car_sleeps_and_stays` | asleep after | 2.44 s | 1 to 8 |
| `rest.parked_car_sleeps_and_stays` | moved by waking up | 0.0566 mm | 0 to 0.1 |
| `rest.parked_car_sleeps_and_stays` | moved in 60 s asleep | 0 mm | 0 to 1.0 × 10^-6 |
| `rest.wrecks_sleep` | both asleep after | 4.2 s | 1 to 12 |
| `rest.wrecks_sleep` | energy books | -0.203 % | -2 to 2 |
| `rest.wakes_when_it_matters` | speed after driving off | 13.3 m/s | 5 to 40 |
| `rest.hit_while_asleep` | speed of the struck car, slept over not | 1.001 | 0.960 to 1.040 |
| `rest.hit_while_asleep` | momentum, slept over not | 1.000 | 0.990 to 1.010 |
<!-- end -->

## Robustness

*10,000 randomised runs of drops, rollovers, kerb strikes, pile-ups and random inputs, with no NaN, no explosions and no energy gain.* The usual test run
does the first 200, in four parts. The long run is `./dev.sh robust 10000`; its last result is in the table of PROGRESS.md.

<!-- table: robust.* -->
| Test | Quantity | Measured | Allowed |
|---|---|---|---|
| `robust.more_runs_100` | runs | 50 | reported only |
| `robust.more_runs_100` | runs with bent or broken parts | 37 | reported only |
| `robust.more_runs_100` | simulated | 227 car seconds | reported only |
| `robust.more_runs_100` | energy unaccounted for, median | 0.0295 % | reported only |
| `robust.more_runs_100` | 99th percentile | 0.433 % | reported only |
| `robust.more_runs_100` | faults | 0 | 0 |
| `robust.more_runs_100` | largest energy gain | 0.207 % | 0 to 2 |
| `robust.more_runs_100` | largest energy loss | -0.433 % | -5 to 0 |
| `robust.more_runs_100` | wall time | 16.1 s | reported only |
| `robust.no_car_is_built_of_tiny_members` | shortest member | 95 mm | 70 to 1000 |
| `robust.more_runs_150` | runs | 50 | reported only |
| `robust.more_runs_150` | runs with bent or broken parts | 35 | reported only |
| `robust.more_runs_150` | simulated | 237 car seconds | reported only |
| `robust.more_runs_150` | energy unaccounted for, median | 0.0173 % | reported only |
| `robust.more_runs_150` | 99th percentile | 0.246 % | reported only |
| `robust.more_runs_150` | faults | 0 | 0 |
| `robust.more_runs_150` | largest energy gain | 0.138 % | 0 to 2 |
| `robust.more_runs_150` | largest energy loss | -0.246 % | -5 to 0 |
| `robust.more_runs_150` | wall time | 13.4 s | reported only |
| `robust.random_runs` | runs | 50 | reported only |
| `robust.random_runs` | runs with bent or broken parts | 42 | reported only |
| `robust.random_runs` | simulated | 228 car seconds | reported only |
| `robust.random_runs` | energy unaccounted for, median | 0.0247 % | reported only |
| `robust.random_runs` | 99th percentile | 0.229 % | reported only |
| `robust.random_runs` | faults | 0 | 0 |
| `robust.random_runs` | largest energy gain | 0.2 % | 0 to 2 |
| `robust.random_runs` | largest energy loss | -0.229 % | -5 to 0 |
| `robust.random_runs` | wall time | 14.3 s | reported only |
| `robust.tracked` | runs | 50 | reported only |
| `robust.tracked` | runs with bent or broken parts | 42 | reported only |
| `robust.tracked` | simulated | 233 car seconds | reported only |
| `robust.tracked` | energy unaccounted for, median | 0.0156 % | reported only |
| `robust.tracked` | 99th percentile | 0.342 % | reported only |
| `robust.tracked` | faults | 0 | 0 |
| `robust.tracked` | largest energy gain | 0.329 % | 0 to 2 |
| `robust.tracked` | largest energy loss | -0.342 % | -5 to 0 |
| `robust.tracked` | wall time | 19 s | reported only |
| `robust.more_runs_50` | runs | 50 | reported only |
| `robust.more_runs_50` | runs with bent or broken parts | 40 | reported only |
| `robust.more_runs_50` | simulated | 244 car seconds | reported only |
| `robust.more_runs_50` | energy unaccounted for, median | 0.0325 % | reported only |
| `robust.more_runs_50` | 99th percentile | 0.34 % | reported only |
| `robust.more_runs_50` | faults | 0 | 0 |
| `robust.more_runs_50` | largest energy gain | 0.34 % | 0 to 2 |
| `robust.more_runs_50` | largest energy loss | -0.268 % | -5 to 0 |
| `robust.more_runs_50` | wall time | 15.3 s | reported only |
| `robust.runs_that_once_failed` | runs | 1 | reported only |
| `robust.runs_that_once_failed` | runs with bent or broken parts | 1 | reported only |
| `robust.runs_that_once_failed` | simulated | 3.5 car seconds | reported only |
| `robust.runs_that_once_failed` | energy unaccounted for, median | 0.0708 % | reported only |
| `robust.runs_that_once_failed` | 99th percentile | 0.0708 % | reported only |
| `robust.runs_that_once_failed` | faults | 0 | 0 |
| `robust.runs_that_once_failed` | largest energy gain | 0.0708 % | 0 to 2 |
| `robust.runs_that_once_failed` | largest energy loss | 0 % | -5 to 0 |
| `robust.runs_that_once_failed` | wall time | 0.113 s | reported only |
| `robust.runs_that_once_failed` | runs | 1 | reported only |
| `robust.runs_that_once_failed` | runs with bent or broken parts | 1 | reported only |
| `robust.runs_that_once_failed` | simulated | 3.5 car seconds | reported only |
| `robust.runs_that_once_failed` | energy unaccounted for, median | 0.117 % | reported only |
| `robust.runs_that_once_failed` | 99th percentile | 0.117 % | reported only |
| `robust.runs_that_once_failed` | faults | 0 | 0 |
| `robust.runs_that_once_failed` | largest energy gain | 0 % | 0 to 2 |
| `robust.runs_that_once_failed` | largest energy loss | -0.117 % | -5 to 0 |
| `robust.runs_that_once_failed` | wall time | 0.117 s | reported only |
| `robust.runs_that_once_failed` | runs | 1 | reported only |
| `robust.runs_that_once_failed` | runs with bent or broken parts | 1 | reported only |
| `robust.runs_that_once_failed` | simulated | 2.5 car seconds | reported only |
| `robust.runs_that_once_failed` | energy unaccounted for, median | 0.0743 % | reported only |
| `robust.runs_that_once_failed` | 99th percentile | 0.0743 % | reported only |
| `robust.runs_that_once_failed` | faults | 0 | 0 |
| `robust.runs_that_once_failed` | largest energy gain | 0.0743 % | 0 to 2 |
| `robust.runs_that_once_failed` | largest energy loss | 0 % | -5 to 0 |
| `robust.runs_that_once_failed` | wall time | 0.111 s | reported only |
| `robust.runs_that_once_failed` | runs | 1 | reported only |
| `robust.runs_that_once_failed` | runs with bent or broken parts | 1 | reported only |
| `robust.runs_that_once_failed` | simulated | 2.5 car seconds | reported only |
| `robust.runs_that_once_failed` | energy unaccounted for, median | 0.0443 % | reported only |
| `robust.runs_that_once_failed` | 99th percentile | 0.0443 % | reported only |
| `robust.runs_that_once_failed` | faults | 0 | 0 |
| `robust.runs_that_once_failed` | largest energy gain | 0.0443 % | 0 to 2 |
| `robust.runs_that_once_failed` | largest energy loss | 0 % | -5 to 0 |
| `robust.runs_that_once_failed` | wall time | 0.188 s | reported only |
| `robust.runs_that_once_failed` | runs | 1 | reported only |
| `robust.runs_that_once_failed` | runs with bent or broken parts | 1 | reported only |
| `robust.runs_that_once_failed` | simulated | 3.5 car seconds | reported only |
| `robust.runs_that_once_failed` | energy unaccounted for, median | 0.184 % | reported only |
| `robust.runs_that_once_failed` | 99th percentile | 0.184 % | reported only |
| `robust.runs_that_once_failed` | faults | 0 | 0 |
| `robust.runs_that_once_failed` | largest energy gain | 0 % | 0 to 2 |
| `robust.runs_that_once_failed` | largest energy loss | -0.184 % | -5 to 0 |
| `robust.runs_that_once_failed` | wall time | 0.137 s | reported only |
| `robust.runs_that_once_failed` | runs | 1 | reported only |
| `robust.runs_that_once_failed` | runs with bent or broken parts | 1 | reported only |
| `robust.runs_that_once_failed` | simulated | 4 car seconds | reported only |
| `robust.runs_that_once_failed` | energy unaccounted for, median | 0.121 % | reported only |
| `robust.runs_that_once_failed` | 99th percentile | 0.121 % | reported only |
| `robust.runs_that_once_failed` | faults | 0 | 0 |
| `robust.runs_that_once_failed` | largest energy gain | 0.121 % | 0 to 2 |
| `robust.runs_that_once_failed` | largest energy loss | 0 % | -5 to 0 |
| `robust.runs_that_once_failed` | wall time | 0.184 s | reported only |
| `robust.runs_that_once_failed` | runs | 1 | reported only |
| `robust.runs_that_once_failed` | runs with bent or broken parts | 1 | reported only |
| `robust.runs_that_once_failed` | simulated | 3.5 car seconds | reported only |
| `robust.runs_that_once_failed` | energy unaccounted for, median | 0.0427 % | reported only |
| `robust.runs_that_once_failed` | 99th percentile | 0.0427 % | reported only |
| `robust.runs_that_once_failed` | faults | 0 | 0 |
| `robust.runs_that_once_failed` | largest energy gain | 0 % | 0 to 2 |
| `robust.runs_that_once_failed` | largest energy loss | -0.0427 % | -5 to 0 |
| `robust.runs_that_once_failed` | wall time | 0.118 s | reported only |
| `robust.runs_that_once_failed` | runs | 1 | reported only |
| `robust.runs_that_once_failed` | runs with bent or broken parts | 1 | reported only |
| `robust.runs_that_once_failed` | simulated | 3.5 car seconds | reported only |
| `robust.runs_that_once_failed` | energy unaccounted for, median | 0.691 % | reported only |
| `robust.runs_that_once_failed` | 99th percentile | 0.691 % | reported only |
| `robust.runs_that_once_failed` | faults | 0 | 0 |
| `robust.runs_that_once_failed` | largest energy gain | 0.691 % | 0 to 2 |
| `robust.runs_that_once_failed` | largest energy loss | 0 % | -5 to 0 |
| `robust.runs_that_once_failed` | wall time | 0.0856 s | reported only |
<!-- end -->

## Determinism

*Matching state hashes across every platform that can be run here, over 60 simulated seconds that include a crash.* `./dev.sh hashes` runs one
scene of 60 s in six parts (every sample vehicle over asphalt, rough soft ground and a ramp into a crate and a wall, and two cars head-on) on x64 (clang and gcc), on ARM64 (gcc, under QEMU, not on an ARM chip) and in WebAssembly (V8), and compares every hash. macOS, Windows and
real ARM hardware were not tested.

## Documented exceptions

- Random runs may be off by +2 % and -5 % of the energy turned over (the brief says 2 % for "every crash"). The largest errors come from rare events such as
  a car that rolls over its own torn-off axle. In the last long run they stayed within the figures given in PROGRESS.md.
- The pickup gives way at a pole by a tenth to a fifth less than in the published tests, see Poles.
- Roofs are as strong as the strongest in the published tests or stronger, see Roofs.
- Skidpad of the hatch and the pickup and braking of the pickup lie within the band of the test but a few percent beyond the car they are compared with.
