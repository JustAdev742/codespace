# Reference data for validation tests

Sourced numbers for the validation suite. Collected 2026-12-23.

## How to read this file

Every number carries one of these labels, on the row or in the table heading.

| Label | Meaning |
|---|---|
| **[S]** | Seen directly in the cited source (page, PDF, or database field). |
| **[C]** | Read by eye off a chart in the cited source. Treat as about +/-5 %. |
| **[D]** | Derived here from [S] or [C] data. The formula is given. |
| **[U]** | **Unconfirmed.** Seen only in a search-engine extract, or not found at all. Do not gate a test on it. |

SI units unless stated. 1 lb = 0.45359 kg, 1 ft = 0.3048 m, 1 mph = 0.44704 m/s.

Contents: [1 Barrier crash](#1-56-kmh-full-width-rigid-barrier) - [2 Road performance](#2-road-performance) - [3 Body-in-white](#3-body-in-white) - [4 Tyres and friction](#4-tyres-and-friction) - [5 Soils](#5-soils-bekker-wong) - [6 Crush formulae and materials](#6-crush-formulae-and-materials) - [7 BeamNG.drive](#7-beamngdrive-public-facts) - [8 Gaps](#8-gaps-and-traps)

---

## 1. 56 km/h full-width rigid barrier

### 1.1 Published fleet statistics [S]

Locey, Garcia-Espana, Toh, Belwadi, Arbogast, Maltese 2012, "Homogenization of Vehicle Fleet Frontal Crash Pulses from 2000-2010", Appendix 1. Adjusted means of NHTSA full-frontal rigid-barrier tests, CFC60. SE = standard error of the mean, **not** vehicle-to-vehicle scatter.
<https://pmc.ncbi.nlm.nih.gov/articles/PMC3503406/>

| Class (56 km/h) | Vehicles | Peak g (SE) | Time of peak, ms | Onset, g/s | Pulse duration, ms (SE) | Delta-V, km/h |
|---|---|---|---|---|---|---|
| Small car | 130 | 43.5 (0.63) | 47.5 | 992 | 91.3 (0.75) | 64.0 |
| **Midsize car** | 130 | **40.6 (0.72)** | **51.5** | **882** | **98.7 (1.00)** | **64.2** |
| Large car | 57 | 38.1 (1.10) | 54.6 | 776 | 105.7 (1.56) | 64.5 |
| Small SUV | 37 | 46.0 (1.07) | 42.7 | 1126 | 90.8 (1.36) | 64.2 |
| Midsize SUV | 100 | 43.9 (0.64) | 44.0 | 1219 | 98.0 (1.45) | 63.9 |
| Large SUV | 26 | 40.0 (1.38) | 51.9 | 1362 | 112.9 (2.10) | 63.7 |
| Small pickup | 20 | 42.7 (1.21) | 38.2 | 1593 | 97.2 (1.72) | 62.8 |
| Large pickup | 42 | 39.9 (1.02) | 43.3 | 1230 | 109.3 (2.36) | 63.9 |
| Minivan | 40 | 36.6 (1.07) | 50.5 | 850 | 111.8 (1.33) | 64.6 |

Speed sweep, midsize car [S]:

| Speed, km/h | Peak g | Time of peak, ms | Pulse duration, ms | Delta-V, km/h |
|---|---|---|---|---|
| 40 | 30.5 | 48.7 | 95.4 | 45.6 |
| 48 | 37.9 | 50.8 | 98.3 | 54.2 |
| 56 | 40.6 | 51.5 | 98.7 | 64.2 |

- Midsize trend at 56 km/h [S]: +0.40 g and -0.74 ms per generation start year.
- Restitution [D]: delta-V / v0 - 1 = 64.2 / 56.3 - 1 = **0.14** for midsize cars (56.3 km/h = 35 mph).

### 1.2 Individual NCAP tests

**Database fields [S]**: test mass, curb mass, speed, static crush. NHTSA Vehicle Crash Test Database:
`https://nrd.api.nhtsa.dot.gov/nhtsa/vehicle/api/v1/vehicle-database-test-results/metadata/{test}`
Example: <https://nrd.api.nhtsa.dot.gov/nhtsa/vehicle/api/v1/vehicle-database-test-results/metadata/10146>

**Pulse values [D]**: computed here from the raw signals:
`https://nrd-static.nhtsa.dot.gov/tsv/vehdb/v{NN000}/v{NNN00}/v{test}/v{test}tsv.{093|094|099|100}`
Example: <https://nrd-static.nhtsa.dot.gov/tsv/vehdb/v10000/v10100/v10146/v10146tsv.093>

Method, so it can be reproduced:

1. Channels: rear sill or rear crossmember, X axis, left and right, primary and redundant (four per test). Ranges below span the channels.
2. Remove the mean of the samples before t = -5 ms.
3. Peak g: SAE J211 CFC60 filter (2-pole Butterworth run forward and backward).
4. Velocity: trapezoid integral of the *unfiltered* signal from the database impact speed. Displacement: second integral.
5. t0 = time of zero velocity. Dmax = displacement there. Rebound = largest reverse velocity within 200 ms. e = rebound / v0.
6. Two different "average g" are given. They are not the same number, so a test must name which one it uses: time average = v0 / (g t0), and distance average = v0^2 / (2 g Dmax).
7. Mean force = m v0^2 / (2 Dmax).

| Test | Vehicle | Test (curb) mass, kg | v0, km/h | Static crush max, mm | Dynamic Dmax, m | Peak g CFC60 | t0, ms | Rebound, m/s | e | Avg g (time) | Avg g (distance) | Mean force, kN |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Sedans and one wagon** | | | | | | | | | | | | |
| 10191 | 2018 Honda Accord 1.5T LX | 1600 (1419) | 56.52 | 498 | 0.642-0.657 | 38.3-41.8 | 69.0-70.4 | 2.44-2.76 | 0.155-0.176 | 22.7-23.2 | 19.1-19.6 | 300-307 |
| 7966 | 2013 Nissan Altima S | 1628 (1426) | 56.21 | 548 | 0.733-0.746 | 34.7-37.2 | 77.2-78.5 | 2.41-2.64 | 0.154-0.169 | 20.3-20.6 | 16.7-17.0 | 266-271 |
| 8035 | 2013 Honda Accord EX-L | 1718 (1539) | 56.26 | 485 | 0.727-0.737 | 35.2-39.8 | 75.5-76.8 | 3.48-3.64 | 0.223-0.233 | 20.7-21.1 | 16.9-17.1 | 285-289 |
| 10146 | 2018 Toyota Camry LE | 1719 (1514) | 57.09 | 518 | 0.733-0.750 | 39.6-47.4 | 72.5-74.2 | 2.53-2.88 | 0.159-0.182 | 21.8-22.3 | 17.1-17.5 | 288-295 |
| 7857 | 2012 BMW 328i | 1747 (1545) | 56.74 | 382 | 0.566-0.574 | 47.8-48.3 | 60.2-61.0 | 2.38-2.63 | 0.151-0.167 | 26.3-26.7 | 22.1-22.4 | 378-383 |
| 9248 | 2015 Mercedes C300 4Matic | 1780 (1624) | 56.27 | 392 | 0.577-0.587 | 49.0-50.7 | 60.5-61.5 | 3.86-4.18 | 0.247-0.267 | 25.9-26.3 | 21.2-21.6 | 371-377 |
| 11571 | 2021 BMW 330i xDrive (3 channels) | 1851 (1658) | 56.35 | 445 | 0.598-0.604 | 43.8-47.9 | 63.6-64.9 | 2.53-2.87 | 0.161-0.184 | 24.6-25.1 | 20.7-20.9 | 376-379 |
| 9763 | 2017 Ford Fusion SE AWD | 1865 (1696) | 56.24 | 441 | 0.643-0.654 | 37.3-39.9 | 71.6-72.6 | 2.46-2.58 | 0.158-0.165 | 21.9-22.2 | 19.0-19.3 | 348-354 |
| 9553 | 2016 VW Golf SportWagen | 1662 (1415) | 56.05 | 450 | 0.589-0.592 | 51.7-56.3 | 59.8-60.9 | 2.56-2.71 | 0.165-0.174 | 26.1-26.6 | 20.9-21.0 | 340-342 |
| **Pickups** | | | | | | | | | | | | |
| 9097 | 2015 Ford F-150 SuperCrew 4x4 | 2571 (2300) | 56.36 | 591 | 0.686-0.692 | 34.5-36.2 | 75.0-76.2 | 2.08-2.26 | 0.133-0.144 | 21.0-21.3 | 18.1-18.2 | 455-459 |
| 10702 | 2019 Chevrolet Silverado 1500 crew | 2609 (2339) | 56.27 | 707 | 0.716-0.721 | 39.5-45.0 | 78.5-80.8 | 1.87-2.25 | 0.120-0.144 | 19.7-20.3 | 17.3-17.4 | 442-445 |
| 8316 | 2014 Chevrolet Silverado 1500 crew | 2788 (2518) | 56.55 | 665 | 0.735-0.762 | 35.9-41.2 | 77.4-82.2 | 1.72-2.76 | 0.109-0.176 | 19.5-20.7 | 16.5-17.1 | 451-468 |

Static crush profile, DPD1 to DPD6 across the front (mm) and measured width [S]:

| Test | DPD1 | DPD2 | DPD3 | DPD4 | DPD5 | DPD6 | Width, mm |
|---|---|---|---|---|---|---|---|
| 10191 Accord 2018 | 351 | 456 | 484 | 483 | 477 | 343 | 1480 |
| 7966 Altima 2013 | 500 | 548 | 533 | 531 | 541 | 495 | 1212 |
| 8035 Accord 2013 | 351 | 426 | 475 | 485 | 470 | 327 | 1424 |
| 10146 Camry 2018 | 380 | 466 | 511 | 518 | 489 | 370 | 1260 |
| 7857 BMW 328i | 139 | 244 | 323 | 375 | 382 | 209 | 1636 |
| 9248 C300 | 200 | 338 | 392 | 391 | 346 | 252 | 1592 |
| 11571 BMW 330i | 365 | 445 | 425 | 370 | 300 | 190 | 1270 |
| 9763 Fusion | 376 | 441 | 441 | 433 | 401 | 329 | 1212 |
| 9553 Golf | 314 | 450 | 418 | 423 | 393 | 347 | 1524 |
| 9097 F-150 | 326 | 392 | 548 | 536 | 412 | 338 | 2370 |
| 10702 Silverado 2019 | 231 | 504 | 635 | 637 | 518 | 266 | 2332 |
| 8316 Silverado 2014 | 349 | 536 | 651 | 648 | 545 | 338 | 1944 |

What the set says [D]:

- **Static crush is not dynamic crush.** Static maximum divided by dynamic Dmax is 0.66-0.77 for the cars and 0.86-0.98 for the pickups. Compare like with like.
- Mainstream midsize sedans (first four rows): test mass 1600-1719 kg, peak 35-47 g, t0 69-79 ms, Dmax 0.64-0.75 m, e 0.15-0.23.
- The premium rear-drive sedans are stiffer: peak 44-51 g, t0 60-65 ms, Dmax 0.57-0.60 m.
- The published midsize mean (40.6 g, e about 0.14) agrees with these individual tests.

Suggested acceptance band for a generic 1600-1720 kg midsize sedan at 56 km/h, taken from the first four rows [D]: peak 35-47 g, t0 69-79 ms, Dmax 0.64-0.75 m, static crush 0.48-0.55 m, e 0.15-0.23, mean force 265-310 kN.

**Extra check, 2014 Toyota Camry LE, test 8545.** Database [S]: 1664 kg test, 1460 kg curb, 56.71 km/h, static crush 529 mm (DPD 445, 494, 529, 523, 468, 409 over 1055 mm). Its four acceleration files are byte-identical to each other and integrate to implausible motion, so **its signals are excluded here**. The CCSA/George Mason model report for this generation gives, for the NCAP test and its simulation, peak barrier force about 900 kN and maximum crush about 650 mm [C], and measured inertias for a 1452 kg Camry [S]: pitch 2519, yaw 2796, roll 560 kg m^2, CG at X = 1063 mm (front-axle datum inferred here) and 561 mm high.
<https://www.ccsa.gmu.edu/wp-content/uploads/2016/06/2012-toyota-camry-tech-summary-v5.pdf>

**Ford Taurus static crush [U]** (search extracts, PDFs not opened): 2004 SE 482 mm at 56.5 km/h (<https://nrd-static.nhtsa.dot.gov/reports/vehdb/v00000/v04700/v04776R002.pdf>); 2013 SEL 478 mm at 55.99 km/h (<https://nrd-static.nhtsa.dot.gov/reports/vehdb/v00000/v07800/v07872R001.pdf>).

### 1.3 Linear crush stiffness, CRASH A and B [S]

Model: force per unit width = A + B x crush. Source: arXiv physics/0511127, Table 2, <https://arxiv.org/pdf/physics/0511127>. Column 3 is named "compact" in the text. The other columns are identified by wheelbase only.

| Column | 1 | 2 | **3 (compact)** | 4 | 5 | 6 |
|---|---|---|---|---|---|---|
| Wheelbase, m | 2.055-2.408 | 2.408-2.581 | **2.581-2.804** | 2.804-2.985 | 2.985-3.129 | 2.769-3.302 |
| Mass, kg | 1122 | 1251 | **1476** | 1794 | 2075 | 1818 |
| Default width, m | 1.544 | 1.707 | **1.844** | 1.956 | 2.027 | 2.007 |
| A, N/m | 52957 | 45417 | **55587** | 62426 | 56990 | 67161 |
| B, N/m^2 | 324475 | 296860 | **386608** | 234726 | 255437 | 869868 |

- These are old generic defaults. The same paper finds BMW 325i (1731 kg, NHTSA test 4248) has initial stiffness 1497 kN/m and average about 810 kN/m, against 712.9 kN/m from the compact default [S].
- From the table in 1.2, an average stiffness m v0^2 / Dmax^2 for the 2018 Accord is 1600 x 15.70^2 / 0.65^2 = about 930 kN/m [D].
- A and B fitted to recent NCAP tests exist in SAE 2024-01-2473, which is paywalled. **Not seen, [U].**

---

### 1.4 Rigid poles of 305 mm [S]

Tests of the Federal Outdoor Impact Laboratory (FOIL) of the US Federal Highway Administration. The reports are scans; the values were read from their tables and figures.

[Crush Characteristics of the 1997 Geo Metro, FHWA-RD-01-047](https://rosap.ntl.bts.gov/view/dot/58224/dot_58224_DS1.pdf): 820 kg, 35 km/h, frontal, pole beside the middle of the car:

| Pole at | 470 mm left | 230 mm left | middle | 230 mm right | 470 mm right |
|---|---|---|---|---|---|
| Peak force on the pole | 170 kN | 268 kN | 245 kN | 194 kN | 152 kN |

Crush 0.52 to 0.62 m in all five (figure 14). The force stays between 30 and 100 kN for the first 0.4 m and rises after that. Broadside at 34.2 km/h, 1060 mm behind the front axle: 102 kN;
the car wrapped round the pole.

[Dynamic Evaluation of the New FOIL Instrumented Rigid Pole, tests 96F008 to 96F015](https://rosap.ntl.bts.gov/view/dot/40883/dot_40883_DS1.pdf), table 6, all in the middle:

| Car | Mass | Speed | Crush | Peak force |
|---|---|---|---|---|
| Volkswagen Rabbit | 907 kg | 14.8 m/s | 0.75-0.85 m | 393 kN |
| Ford Festiva | 816 and 820 kg | 10.1 and 10.3 m/s | 0.49-0.54 m | 190 and 150 kN |
| Ford F-150 | 1941 kg | 12.4 m/s | 0.79-0.89 m | 673 kN |
| Chevrolet C2500 | 2051 kg | 13.3 m/s | 0.80-0.92 m | 864 kN |

The report notes little or no rebound for the pickups, and that the engines were pushed into the bulkhead.

### 1.5 Roof strength [S]

A plate is pushed on one side of the roof for 127 mm. FMVSS 216a asks for 3.0 times the car's weight, the [IIHS](https://www.iihs.org/ratings/about-our-tests/roof-strength) for 4.0 to call it good.

| Car | Strength / weight |
|---|---|
| [Mazda 3, 2014](https://www.iihs.org/ratings/vehicle/mazda/3-4-door-sedan/2014) | 6.36 |
| [Honda Civic, 2014](https://www.iihs.org/ratings/vehicle/honda/civic-4-door-sedan/2014) | 5.85 |
| [Tesla Model 3](https://www.iihs.org/ratings/vehicle/tesla/model-3/2019) | 5.85 |
| [Volkswagen Golf, 2014](https://www.iihs.org/ratings/vehicle/volkswagen/golf-4-door-hatchback/2014) | 5.25 |
| [Subaru Impreza, 2014](https://www.iihs.org/ratings/vehicle/subaru/impreza-4-door-sedan/2014) | 5.20 |
| [Tesla Model Y](https://www.iihs.org/ratings/vehicle/tesla/model-y/2021) | 4.42 |
| [Toyota Tundra, 2013](https://www.iihs.org/ratings/vehicle/toyota/tundra-crew-cab-pickup/2013) | 3.94 |

## 2. Road performance

### 2.1 Instrumented tests, Car and Driver [S]

Braking is 70-0 mph in the source. The "100-0 km/h" column is **[D]**: distance x (100 / 112.65)^2 = x 0.788, which assumes constant deceleration. "0-60" is 0-60 mph (96.6 km/h), **not** 0-100 km/h, and is not converted.

| Car | Mass, kg | 0-60 mph, s | 70-0 mph, m (ft) | 100-0 km/h, m [D] | Mean decel, m/s^2 [D] | Skidpad, g | Source |
|---|---|---|---|---|---|---|---|
| **Saloons** | | | | | | | |
| 2018 Honda Accord 1.5T (FWD) | 1496 | 7.3 | 49.7 (163) | 39.1 | 9.9 | 0.89 | [link](https://autos.yahoo.com/2018-honda-accord-1-5t-233000760.html) |
| 2017 BMW 330i auto (RWD) | 1619 | 5.4 | 51.2 (168) | 40.3 | 9.6 | 0.83 | [link](https://autos.yahoo.com/2017-bmw-330i-automatic-195600351.html) |
| 2019 BMW 330i, summer tyres (RWD) | not noted | 5.3 | 45.7 (150) | 36.0 | 10.7 | 0.94 | [link](https://autos.yahoo.com/does-rear-drive-sport-version-180000167.html) |
| 2018 Toyota Camry XSE V6 (FWD) | 1662 | 5.8 | 50.9 (167) | 40.1 | 9.6 | 0.87 | [link](https://news.yahoo.com/2018-toyota-camry-xse-v-183300942.html) |
| **Compact hatch** | | | | | | | |
| 2022 VW Golf GTI DCT | 1431 | 5.1 | 46.0 (151) | 36.3 | 10.6 | 0.97 | [link](https://autos.yahoo.com/tested-2022-volkswagen-golf-gti-110000682.html) |
| **Pickup** | | | | | | | |
| 2017 Ford F-150 3.5 EcoBoost 4x4 | 2483 | 5.7 | 53.9 (177) | 42.5 | 9.1 | 0.76 | [link](https://autos.yahoo.com/2017-ford-f-150-3-232800627.html) |
| 2018 Ford F-150 2.7 4x2 SuperCrew | 2141 | 5.9 | 50.9 (167) | 40.1 | 9.6 | 0.79 | [link](https://autos.yahoo.com/2018-ford-f-150-2-220000697.html) |
| **Sports car** | | | | | | | |
| 2025 Porsche 911 Carrera GTS (532 hp) | 1650 | 2.5 | 42.7 (140) | 33.6 | 11.5 | 1.07 | [link](https://www.aol.com/articles/tested-porsche-911-carrera-gts-130000143.html) |
| 2022 Porsche 911 Carrera GTS | 1542 | 2.8 | 43.6 (143) | 34.3 | 11.2 | 1.06 | same page |

Specification for the 330i [S]: 190 kW (258 PS), 400 Nm, wheelbase 2851 mm, track 1579 / 1588 mm, tyres 225/40R19 front and 255/35R19 rear.
<https://www.auto-motor-und-sport.de/mittelklasse/bmw-330i-vierzylinder-turbo/technische-daten/>

The Accord 1.5T is the closest match to "1450-1600 kg". The 330i is the closest rear-drive match. The Porsche figures were read through a page-extraction tool, not in the page itself.

### 2.2 Metric figures and slalom, all [U]

Search extracts only. The pages did not show their test tables when opened. Plausible and consistent with 2.1, but confirm before gating a test on them.

| Car | 0-100 km/h, s | 100-0 km/h, m | Decel, m/s^2 | 18 m slalom, km/h | Source |
|---|---|---|---|---|---|
| BMW 330i M Sport | 5.8 | 33.8 | 11.4 | - | auto motor und sport |
| BMW 330i xDrive M Sportpaket (04/2024) | - | 34.4-35.0 | 11.0-11.2 | 68.9 | [link](https://www.auto-motor-und-sport.de/test/kosten-realverbrauch-bmw-330i-xdrive-m-sportpaket/technische-daten/) |
| BMW 320i Touring M Sport | - | 35.3 | 10.9 | 67.0-67.3 | [link](https://www.auto-motor-und-sport.de/test/kosten-realverbrauch-bmw-320i-touring-m-sport/technische-daten/) |

Edmunds, 2012 BMW 328i [U]: 60-0 mph 115 ft, 0.88 g, slalom 67.1 mph (site refused access).

### 2.3 Heavy truck, FMVSS 121 Table II, 60 mph, service brake [S]

49 CFR 571.121, <https://www.ecfr.gov/current/title-49/subtitle-B/chapter-V/part-571/subpart-B/section-571.121>. Mean deceleration is [D] = v^2 / (2 d).

| Vehicle | Stopping distance limit, ft (m) | Mean decel, m/s^2 |
|---|---|---|
| Loaded tractor (2-axle; 3-axle up to 70,000 lb; 4+ axle up to 85,000 lb GVWR) | **250 (76.2)** | 4.7 |
| Heavier loaded tractors | 310 (94.5) | 3.8 |
| Loaded single-unit truck | **310 (94.5)** | 3.8 |
| Bus | 280 (85.3) | 4.2 |
| Unloaded single-unit truck | 335 (102.1) | 3.5 |
| Bobtail tractor | 235 (71.6) | 5.0 |
| Loaded tractor, older rule (Table IIa) | 355 (108.2) | 3.3 |

Emergency brake limits at 60 mph: 613 ft, or 720 ft for a bobtail tractor [S]. These are legal maxima, so a simulated truck should stop **shorter**.

---

## 3. Body-in-white

### 3.1 Mass and static torsional stiffness

| Body | Mass, kg | Torsional stiffness, kNm/deg | Kind | Source |
|---|---|---|---|---|
| Nippon Steel concept G6 (2008) | 333.0 | 16.3 | CAE [S] | [Report 122-15](https://www.nipponsteel.com/en/tech/report/pdf/122-15.pdf) |
| Nippon Steel concept G7 (2012) | 307.1 | 20.6 | CAE [S] | same |
| "Typical passenger car" | - | 17-40 | stated range [S] | [Chalmers 2015](https://publications.lib.chalmers.se/records/fulltext/219391/219391.pdf) |
| Chalmers "Model-B" | - | 34.4 (rig); 27.1-37.9 by other methods | test and CAE [S] | [Chalmers 2019](https://odr.chalmers.se/bitstreams/7ce6c3c5-4ef6-4727-b21f-872205140544/download) |
| Small saloon, Fiat | about 276 [D] (69 kg quarter body x 4) | - | [S] for 69 kg | [METU thesis](https://open.metu.edu.tr/bitstream/handle/11511/14123/index.pdf) |
| SciELO reference sedan | - | 16.7; bending 14.8 kN/mm | [U] | [link](https://www.scielo.br/j/lajss/a/vy7V7hgTgZcXXjrfq7vzQSL/?lang=en) |
| UTM study target | 262 | 8.5; bending 5.2 kN/mm | [U] | [link](https://journals.utm.my/jurnalteknologi/article/download/5597/5541/25928) |

- The Nippon Steel figures include windshield, suspension member and bumper.
- Suspension roll stiffness is 1000-2500 Nm/deg per axle [S] (Chalmers 2015), so the body is about ten times stiffer than the suspension it carries.

### 3.2 Natural frequencies

| Body | 1st torsion, Hz | 1st bending, Hz | Other modes | Kind | Source |
|---|---|---|---|---|---|
| Fiat small saloon BIW | **21.7** | **41.1** | torsion 27.7, 35.9; bending 47.3 | measured [S] | [METU thesis](https://open.metu.edu.tr/bitstream/handle/11511/14123/index.pdf) |
| same, FE model | 24.2 | 42.2 | 30.1, 36.0, 49.2 | FE [S] | same |
| Hyundai BIW | 25.8 (rear), 28.1 (front) | 44.5 | lateral 37.4 | [S] | [paper](https://koreascience.kr/article/CFKO200020828518878.pdf) |
| **Same Hyundai, full vehicle** | **16.8** | **21.8** | - | [S] | same |
| Hyundai reinforced BIW / vehicle | 37.6 / 22.1 | 53.0 / 26.2 | - | [S] | same |
| Volvo XC90 BIW | mode shape not classified here | - | 35.0, 39.1, 43.7, 46.1, 50.0, 52.7, 57.2, 59.9, 62.2, 64.5 | measured [S] | [Chalmers thesis](https://odr.chalmers.se/bitstreams/6edcda5e-433c-4559-bf55-765025b6e1e2/download) |

Trim, glass, doors and powertrain **lower** the body modes by a third to a half (Hyundai: torsion about 26-28 to 16.8 Hz, bending 44.5 to 21.8 Hz). Test a complete simulated car against the full-vehicle row, not the BIW row.

### 3.3 Structural damping

| Item | Damping ratio | Source |
|---|---|---|
| Volvo XC90 BIW, average over modes | **0.0049** measured [S] | [Chalmers thesis](https://odr.chalmers.se/bitstreams/6edcda5e-433c-4559-bf55-765025b6e1e2/download) |
| Same, with subframe attached | **0.0051** measured [S] | same |
| A bonnet alone, 1st torsion mode | 0.0076 [S] | [MDPI Machines](https://www.mdpi.com/2075-1702/12/12/862) |
| Trimmed body | **not found, [U]** | Search extracts of SAE papers say only that it is higher and hard to measure. |

Solver energy tests should therefore target about 0.5 % of critical for bare structure. More than that is numerical damping.

---

## 4. Tyres and friction

No single source gave a full measured set for one 205/55R16 or 225/45R17 tyre. The rows below come from neighbouring sizes, and each row names its tyre.

### 4.1 Stiffness

| Quantity | Value | Tyre | Source |
|---|---|---|---|
| Vertical stiffness | 209,652 N/m at 2.2 bar [S] | 205/60R15 (MF-Tyre set) | [Chalmers 2013, app.](https://publications.lib.chalmers.se/records/fulltext/193515/193515.pdf) |
| Vertical damping | 50 N s/m [S] | same | same |
| Carcass longitudinal stiffness | 358,066 N/m [S] | same | same |
| Carcass lateral stiffness | 102,674 N/m [S] | same | same |
| Dynamic vertical stiffness | 224 N/mm at 0 Hz, 230 at 15 Hz, 250 at 30 Hz [C] | 225/55R17 run-flat | [KIT, Fig. 6.7](https://publikationen.bibliothek.kit.edu/1000073428/5006639) |
| Vertical stiffness formula | Kz = 2.74 p sqrt(2 R b) + 33,800 N/m (p in Pa, b tread width and R radius in m), within 10 % [S] | radial tyres, car to truck | [Chalmers thesis, eq. 2.16](https://odr.chalmers.se/bitstreams/51ee386c-7ef7-4196-9eb8-82f835ff00c6/download) |
| Vertical stiffness [U] | 236,700 N/m, FNOMIN 6500 N, PKY1 -20.505 | 205/60R15 91V | [Eng-Tips](https://eng-tips.com/threads/pacejka-coefficents-for-lateral-dynamics.348016), page blocked |

205/60R15 geometry [S]: free radius 0.3135 m, width 0.205 m, rim radius 0.1905 m, nominal load 4000 N. <https://help.altair.com/hwdesktop/hwx/topics/motionview/mf-swift_mf-tyre_reduced_tire_input_props_r.htm>

### 4.2 Cornering, longitudinal slip and contact length against load

Chart A [C]: Chalmers 2013, Fig. 15, nominal pressure, tyre size not stated. Chart B [C]: Chalmers *Vehicle Dynamics Compendium*, Fig. 2-18, tyre not stated. Chart C [C]: Chalmers 2013, Fig. 17, measured, Continental 225/55R16 at 2.1 bar.
Links: [Chalmers 2013](https://publications.lib.chalmers.se/records/fulltext/193515/193515.pdf), [Compendium](https://publications.lib.chalmers.se/records/fulltext/244369/244369.pdf)

| Load, N | Cornering stiffness, N/rad (chart B) | Longitudinal slip stiffness, N per unit slip (chart B) | Same (chart C) | Contact length, mm (chart B line) |
|---|---|---|---|---|
| 2000 | 52,000 | 62,000 | 54,000 | 80 |
| 4000 | 93,000 | 133,000 | 97,000 | 123 |
| 5000 | 107,000 | 172,000 | - | 145 |
| 6000 | 114,000 | 210,000 | 137,000 | 167 |
| 8000 | 123,000 | 285,000 | - | 210 |
| 10000 | 123,000 | 340,000 | - | 254 |

- Chart A, cornering stiffness in N/deg: about 1260 at 3000 N, 1580 at 4900 N, 1600 at 6700 N, 1490 at 8600 N (72,000 / 90,500 / 91,700 / 85,400 N/rad [D]).
- **Shape to test:** cornering stiffness rises, flattens near 5-8 kN and then falls. Longitudinal stiffness keeps rising almost in proportion to load.
- Contact length fit printed on the chart: L [mm] = 0.0218 Fz [N] + about 35.5 [S]. The last digits of the intercept are hard to read. The compendium notes that other data are more degressive.
- Charts B and C differ by about 35 % in longitudinal stiffness at 4 kN. Take 100,000-135,000 N as the plausible range.

**Tread shear stiffness** (brush model, per unit contact length). The compendium gives Cx = G W L^2 / (2 H), which is Cx = 2 cp a^2 with half-length a = L/2 [S]. No measured value was found. Two estimates [D]:

- From chart B at 4 kN: cp = 133,000 / (2 x 0.0615^2) = about 1.8e7 N/m^2.
- From KIT tread data for a 205/55R16 run-flat (tread modulus 2.0e6 N/m^2, height 7 mm, void ratio 0.35 [S], Table 8.1), taking G = E/3: cp = (6.7e5 x 0.205 x 0.65) / 0.007 = about 1.3e7 N/m^2.

**Camber stiffness**: typically 5-10 % of cornering stiffness [S] (Compendium, 2.5.6.3). At 4 kN that is about 4,700-9,300 N/rad [D].

### 4.3 Relaxation length against load [C]

"Standard passenger tyre", small slip. Besselink, Schmeitz, Pacejka, "An improved Magic Formula/Swift tyre model that can handle inflation pressure changes", Fig. 5: <https://typeset.io/pdf/an-improved-magic-formula-swift-tyre-model-that-can-handle-3t2es08140.pdf>

| Load, N | 1.9 bar | 2.2 bar | 2.5 bar | 2.7 bar | 3.0 bar |
|---|---|---|---|---|---|
| 3000 | 0.51 m | 0.46 | 0.42 | 0.40 | 0.37 |
| 5000 | 0.75 m | 0.69 | 0.64 | 0.61 | 0.58 |
| 7000 | 0.91 m | 0.86 | 0.81 | 0.78 | 0.74 |

Definition [S]: sigma_y = cornering stiffness / carcass lateral stiffness, and sigma_x = slip stiffness / carcass longitudinal stiffness.

Relaxation length **falls with slip angle** [C]: TNO, <https://publications.tno.nl/publication/34606988/ORSVMS/schmeitz-2013-mftyre-presentatie.pdf>

| Slip angle | 2000 N | 4000 N | 6000 N |
|---|---|---|---|
| 0.5 deg | 0.37 m | 0.62 | 0.87 |
| 1 deg | 0.27 m | 0.55 | 0.79 |
| 2 deg | 0.10 m | 0.21 | 0.35 |
| 3 deg | 0.05 m | 0.12 | 0.21 |
| 5 deg | 0.02 m | 0.03 | 0.08 |

### 4.4 Rolling resistance

- Measured force at 2.0 bar, same MF-Swift paper, Fig. 4 [C]: at 5.4 kN, 41 / 43 / 46 / 59 N at 20 / 35 / 55 / 110 km/h (coefficient 0.0076-0.011 [D]). At 3.6 kN: 27 / 29 / 31 / 40 N (0.0075-0.011 [D]).
- Scaling for passenger cars [S]: Frr = Frr,ISO (p / pISO)^-0.4 (Fz / Fz,ISO)^0.85.
- Surface values, Wong via <https://hpwizard.com/tire-friction-coefficient.html> [S], car / truck: concrete 0.015 / 0.010, medium-hard soil 0.08 / 0.06, sand 0.30 / 0.25.
- Bosch, same page [S]: concrete or asphalt 0.013, rolled gravel 0.02, unpaved 0.05, field 0.10-0.35, truck on road 0.006-0.010.

### 4.5 Friction, peak and sliding [S]

Wong, *Theory of Ground Vehicles* 2nd ed., p. 26, as quoted at <https://hpwizard.com/tire-friction-coefficient.html>. Average values.

| Surface | Peak | Sliding | Sliding / peak [D] |
|---|---|---|---|
| Asphalt and concrete, dry | 0.80-0.90 | 0.75 | 0.88 |
| Asphalt, wet | 0.50-0.70 | 0.45-0.60 | 0.88 |
| Concrete, wet | 0.80 | 0.70 | 0.88 |
| Gravel | 0.60 | 0.55 | 0.92 |
| Earth road, dry | 0.68 | 0.65 | 0.96 |
| Earth road, wet | 0.55 | 0.40-0.50 | 0.82 |
| Snow, hard-packed | 0.20 | 0.15 | 0.75 |
| Ice | 0.10 | 0.07 | 0.70 |
| Sand | **not found, [U]** | **[U]** | Use the soil model in section 5. |

Bosch, new tyre, dry / wet by speed, same page [S]: 0.85 / 0.65 at 50 km/h, 0.80 / 0.60 at 90 km/h, 0.75 / 0.55 at 130 km/h. Ice 0.10 or less. Truck tyre on concrete averages 0.756 dry and 0.641 wet.

**These road values are too low for a modern summer tyre.** The cars in 2.1 averaged 9.6-11.5 m/s^2 when braking and reached 0.83-1.07 g on the skidpad, so their tyres must peak above 1.0 on a test surface [D]. A measured peak lateral friction for a named 205/55R16 or 225/45R17 tyre was **not found, [U]**.

---

## 5. Soils (Bekker-Wong)

Pressure-sinkage: p = (kc / b + kphi) z^n. Shear: tau = (c + p tan phi)(1 - exp(-j / K)). b is the smaller side of the contact patch.

**Units trap:** the units of kc and kphi depend on n, so parameters cannot be mixed between rows.

### 5.1 Full parameter sets (sinkage and shear) [S]

| Soil | n | kc, kN/m^(n+1) | kphi, kN/m^(n+2) | c, kPa | phi, deg | K, m | Unit weight | Source |
|---|---|---|---|---|---|---|---|---|
| **Dry sand** | 1.1 | 0.9 | 1523.4 | 1.0 | 30.0 | 0.025 | 16.18 kN/m^3 | [PoliTo 16627, Table 2.1](https://webthesis.biblio.polito.it/16627/1/tesi.pdf) |
| **Sandy loam** | 0.7 | 5.3 | 1515.0 | 1.7 | 29.0 | 0.025 | 15.20 kN/m^3 | same |
| **Clayey soil** | 0.5 | 13.2 | 692.2 | 4.14 | 13.0 | 0.01 | 13.24 kN/m^3 | same |
| Dry sand (second set) | 1.1 | 0.95 | 1530 | 1.04 | 28.0 (0.489 rad) | 0.036 long., 0.013 lat. | 1555 kg/m^3 | [PoliTo 16888, Table 1](https://webthesis.biblio.polito.it/16888/1/tesi.pdf) |
| LETE sand (loose set) | 0.71 | 6.94 | 505.8 | 1.15 | 31.5 | 0.036 / 0.013 | 1555 kg/m^3 | same, Table 2 |
| Loam sand | 0.66 | 6.9 | 752 | 3.7 | 29.8 (0.520 rad) | 0.036 / 0.013 | 1280 kg/m^3 | same, Table 3 |
| LETE sand (stiff set) | 0.793 | 102 | 5301 | 1.3 | 31.1 | 0.012 | - | [Chrono list, quoting Wong](https://mail-archive.com/projectchrono@googlegroups.com/msg01991.html) |
| North Gower clayey loam, 46 % water | 0.73 | 4.16 | 2471 | 6.1 | 26.6 | 0.01 | - | [PoliTo 34661, Table 20](https://webthesis.biblio.polito.it/34661/1/tesi.pdf) |

The first three rows agree with the University of Maryland ENAE 788X slides (dry sand 1.1 / 990 / 1,528,000; sandy loam 0.7 / 5270 / 1,515,000; clay 0.5 / 13,190 / 692,200 in N units) [S]: <https://spacecraft.ssl.umd.edu/academics/788XF24/788XF24L07.terramechanics1.pdf>

### 5.2 Sinkage only, soft clay and snow [S]

| Soil | n | kc, kN/m^(n+1) | kphi, kN/m^(n+2) | Source |
|---|---|---|---|---|
| Heavy clay, WES 40 | 0.11 | 1.84 | 103 | [arXiv 2506.22579, Table A2](https://arxiv.org/pdf/2506.22579) |
| Lean clay, WES 32 | 0.15 | 1.52 | 119 | same |
| Dry loose sand | 1.01 | 0 | 1580 | same |
| Dry compact sand | 1.15 | 95.7 | 3270 | same |
| Sandy loam | 0.81 | 11.9 | 674 | same |
| Soft snow | 1.53 | 6.16 | 149 | same |
| Snow 1 | 1.6 | 4.37 | 196.72 | [Lines et al., ISTVS 2021, Table 1, quoting Wong 2001](https://par.nsf.gov/servlets/purl/10304353) |
| Snow 2 | 1.6 | 2.49 | 245.90 | same |
| Snow 3 | 1.44 | 10.55 | 66.08 | same |

- For a **mud pit**, "heavy clay WES 40" is the best sourced candidate. With n = 0.11 its bearing pressure is almost constant, about 80-100 kPa for sinkage of 0.05-0.3 m at b = 0.2 m [D].
- Shear modulus K, Wong via Altair [S]: 0.010 m firm sand, 0.025 m loose sand, about 0.006 m compacted clay, 0.025-0.05 m undisturbed fresh snow. <https://help.altair.com/hwdesktop/hwx/topics/motionview/soft_soil_tire_r.htm>
- Cohesion and friction angle by soil class [S], Table A1 of arXiv 2506.22579: lean clay 20 kPa / 27 deg, fat clay 25 kPa / 22 deg, poorly graded sand 0 / 36 deg, silt 0 / 33 deg, well-graded gravel 0 / 40 deg. Very soft soil cohesion is 0-10 kPa.
- Snow cohesion and friction angle: **not found, [U]**.

---

## 6. Crush formulae and materials

### 6.1 Mean axial crush force, square box column (Abramowicz, Wierzbicki, Jones) [S]

c = side length, h = wall thickness, sigma0 = flow stress, M0 = sigma0 h^2 / 4, 2H = fold length, b = rolling radius.

```
(Pm / M0) kappa = 17.76 (b/h) + 4 pi (c/h)(h/H) + 9.184 (H/h)(h/b)
b/h = 0.72 (c/h)^(1/3)      H/h = 0.99 (c/h)^(2/3)
kappa = 0.73   (effective crushing distance / 2H, mild steel)
```

Substituting [D, checked numerically]:

```
Pm = 52.20 M0 (c/h)^(1/3) = 13.05 sigma0 h^(5/3) c^(1/3)
```

- Sources: Anand et al. 2024, Int. J. Impact Eng. 188, 104946, eq. 17 and the kappa = 0.73 note, <https://repository.tudelft.nl/file/File_b558bd2a-5504-4166-b797-23a1f535a6fc>. Malawat et al., eqs. 13-19, <https://ijtech.eng.ui.ac.id/download/article/2297>, whose 34.82 + 2 x 8.69 = 52.20 for a tube without holes confirms the constant independently.
- Flow stress: a related TU Delft paper uses sigma0 = 0.92 sigma_u [S]. <https://repository.tudelft.nl/file/File_fecfd38e-ec6a-4314-ad6b-593c7874f2d3>
- Dynamic crush [S] (Malawat eqs. 20-23): Pm,dyn = Pm [1 + (0.33 V / (c D))^(1/p)], with V the impact speed and 0.33 V / c the mean strain rate.
- Empirical alternative, Magee and Thornton 1978 [S]: Pm = 17 sigma0 c^0.2 h^1.8.

### 6.2 Kecman bending collapse, rectangular box, peak moment [S]

Masuda and Chen, <https://www.intechopen.com/chapters/58298>. a = compression flange width, b = web depth, t = wall, sigma_s = yield. **Take these from the PDF:** an automatic text extract of the page misplaced the brackets in Mel and Mpl.

```
sigma_buc = k pi^2 E / (12 (1 - nu^2)) (t/a)^2        k = 5.23 + 0.16 a/b
Mel = sigma_s t b (a + b/3)          Mpl = sigma_s t b (a + b/2)
ae  = a (0.7 sigma_buc / sigma_s + 0.3)

sigma_buc <  sigma_s:              Mmax = sigma_s t b^2 [2a + b + ae (3a/b + 2)] / (3 (a + b))
sigma_s <= sigma_buc < 2 sigma_s:  Mmax = Mel + (Mpl - Mel)(sigma_buc - sigma_s) / sigma_s
sigma_buc >= 2 sigma_s:            Mmax = Mpl
```

Check [D]: with ae = a, the first case reduces to Mel, so the curve is continuous.
Limit [S]: the authors report large errors against finite elements at high aspect ratios.

### 6.3 Moment against rotation after collapse

Kecman's closed-form hinge curve was **not found in an accessible source, [U]**. His 1983 paper (Int. J. Mech. Sci. 25) and his thesis were not reachable. Do not reconstruct it from memory.

What is available: Kotelko, "Ultimate Load and Postfailure Behaviour of Box-Section Beams Under Pure Bending", <https://et.ippt.gov.pl/index.php/et/article/view/1460>. It uses Kecman's mechanism (called R1) and compares it with tests.

- Method [S]: sum the plastic work on the yield lines, W(theta) = sum(m d_i beta_i) + rolling terms, with m = sigma_y t^2 / 4 per unit length. Then M(theta) = dW / dtheta by central difference. R1 fits the tests best.
- Slender box, a = 110, b = 140 mm, sigma_y = 250 MPa, Fig. 9 test points [C]: M / Mmax = 1.00 at 0.20 deg, 0.84 at 0.25, 0.75 at 0.35, 0.56 at 0.80.
- Compact box, a = 50, b = 60 mm, sigma_y = 168 MPa, Fig. 10 tests [C]: peak near 0.75-1.0 deg, then about 0.55 of peak at 4 deg.
- The captions do not give wall thickness, so use only the normalised shape. The hinge softens steeply and then levels out, and a frame element should reproduce that.

### 6.4 Strain rate: Cowper-Symonds [S]

sigma_dyn / sigma_static = 1 + (rate / D)^(1/q)

| Material | D, 1/s | q | Source |
|---|---|---|---|
| Mild steel, initial yield | **40.4** | **5** | [Storheim, NTNU 2016](https://www.ntnu.edu/documents/20587845/701457412/Storheim_PhD_Thesis_NTNU_2016.pdf/c1dcffe3-0ae2-46a7-8e1b-a21c6f758aa8); also [Malawat](https://ijtech.eng.ui.ac.id/download/article/2297) and [Galle](https://acris.aalto.fi/ws/portalfiles/portal/31627028/ENG_Galle_et_al_Combined_strain_rate_Ocean_Engineering.pdf) |
| High-tensile steel, initial yield | **3200** | **5** | Storheim, citing Jones 2012 and Paik and Thayamballi 2003 |
| IF (deep-drawing) steel, 22 C | 252.5 | 3.89 | [OSTI 759187](https://www.osti.gov/servlets/purl/759187) |
| Aluminium, commonly listed | 6500 | 4 | [Hsu and Jones 2004](https://lajss.org/index.php/LAJSS/article/download/51/45/48) |
| 6061-T6, passes through scattered tests | 1.288e6 | 4 | same |

**Warning for crush energy.** Storheim says constants fitted to initial yield, such as 40.4 / 5, significantly overestimate the strengthening at large plastic strain, which is where crash energy goes. The automotive data below agree.

Measured DP600-HR [S], AISI/DOE, Table 4, <https://www1.eere.energy.gov/manufacturing/resources/steel/pdfs/report_trp_0038.pdf>:

| Strain rate, 1/s | 0.005 | 0.1 | 10 | 100 | 500 | 1000 |
|---|---|---|---|---|---|---|
| Yield, MPa | 397 | 430 | 490 | 500 | 549 | - |
| Ultimate, MPa | 628 | 629 | 677 | 700 | 712 | 709 |
| Yield factor [D] | 1.00 | 1.08 | 1.23 | 1.26 | 1.38 | - |
| Ultimate factor [D] | 1.00 | 1.00 | 1.08 | 1.11 | 1.13 | 1.13 |

At 500 /s the mild-steel constants give 2.65 and the high-tensile constants 1.69 [D]. DP600 shows 1.38 at yield and 1.13 at ultimate. For sheet steels generally, ultimate stress rises about 20.4 MPa per decade of strain rate [S, same report]. **Aluminium 6000-series is close to rate-insensitive** (Hsu and Jones).

### 6.5 Material properties

| Material | Yield, MPa | Ultimate, MPa | Elongation, % | Label | Source |
|---|---|---|---|---|---|
| DP600-GI, tested | 412 | 666 | 23.2 total, 15.3 uniform; n = 0.16 | [S] | [AISI/DOE Table 1](https://www1.eere.energy.gov/manufacturing/resources/steel/pdfs/report_trp_0038.pdf) |
| DP600-HR, tested | 437 | 616 | 28.9 / 19.6; n = 0.22 | [S] | same |
| DP600 grade (330Y590T) | 330-430 | 590 min | A80 20 min; n 0.14 min | [S] | [thyssenkrupp](https://www.Thyssenkrupp-steel.com/media/content_1/publikationen/produktinformationen/dp_w_dp_k/thyssenkrupp_dp-w_dp-k_product_information_steel_en.pdf) |
| HSLA350-GI, tested | 356 | 441 | 28.1 / 15.8; n = 0.13 | [S] | AISI/DOE Table 1 |
| HSLA340 (HC340LA) | 320-420 | 400-510 | 17 min | [S] | [Total Materia](https://www.totalmateria.com/en-us/material/1414717) |
| BH300-GI, tested | 309 | 412 | 35.8 / 20.4; n = 0.19 | [S] | AISI/DOE Table 1 |
| DP800-GA, tested | 462 | 839 | 17.9 / 12.3; n = 0.13 | [S] | same |
| Mild deep-drawing DC04 | 210 max (140 for design) | 270-350 | A80 38 min; n 0.18 min | [S] | [thyssenkrupp DC](https://www.Thyssenkrupp-steel.com/media/content_1/publikationen/produktinformationen/dd_dx_dc/thyssenkrupp_dd-dc-dx_product_information_steel_en.pdf) |
| Mild deep-drawing DX54D | 120-220 | 260-350 | A80 36 min; n 0.18 min | [S] | same |
| Boron steel 22MnB5, hot stamped | over 1000 | about 1500 | 6-7 | **[U]** | [Imperial review](https://spiral.imperial.ac.uk/bitstream/10044/1/108944/2/2024%20IJLMM%20-%20Li%20et%20al%20Data-informed%20review%20of%20hot%20stamping.pdf), extract only; the link returned 404 when checked |
| Boron steel 22MnB5, as delivered | 300-450 | 500-650 | 18 min | **[U]** | Salzgitter data sheet, extract only |
| AA6016-T4 sheet, tested | 100.9 | 215.1 | 22.1 | [S] | [PoliTo, Metals 2020, 10, 242](https://iris.polito.it/bitstream/11583/2800372/1/metals-10-00242-v2-%20High%20Strain%20Rate%20Behavior%20of%20Aluminum%20Alloy%20for%20Sheet%20Metal%20Forming%20Processes.pdf) |
| AA6016-T6 sheet, tested | 174.4 | 258.6 | 14.1 | [S] | same |
| AA6082-T6 extrusion, wall up to 5 mm | 250 min | 290 min | 8 min | [S] | [Hydro](https://hydro.com/globalassets/08-about-hydro/hydro-worldwide/austria/nenzing/alloy-data-sheets/hydro-en-aw-6082.pdf) (EN 755-2) |
| AA6082-T6 extrusion, over 5 mm | 260 min | 310 min | 10 min | [S] | same |
| AA6082-T4 extrusion | 110 min | 205 min | 14 min | [S] | same |

Elongation is not comparable between rows with different gauge lengths (A80, A50, total, uniform).

### 6.6 How far sheet steel bends before it cracks [S]

Bending angle to VDA 238-100, 1.5 mm, minimum values from [thyssenkrupp, product information MBW](https://www.thyssenkrupp-steel.com/media/content_1/publikationen/produktinformationen/mbw/thyssenkrupp_mbw_produktinformation_steel_de.pdf) (May 2025, German):

| Grade | Yield strength, MPa | Angle, degrees |
|---|---|---|
| MBW 500 | 400 | 130, no crack when the test ended |
| MBW 600 | 450 | 130, no crack when the test ended |
| MBW 1200 | 900 | 70 |
| MBW 1500 | 1000 | 50, or 55 after paint baking |
| MBW-W/K 1500 | 1000 | 60, or 65 after paint baking |
| MBW 1900 | 1250 | 35 |

---

## 7. BeamNG.drive, public facts

Public documentation, website and forum posts only. No JBeam vehicle files or code were opened.

### 7.1 Physics rate

- **2000 Hz, official [S].** "Physics Steps compute exactly 0.5ms of simulation time (by default), often written as 2000Hz". The same page says a command-line argument can change the rate, for example to 4000 Hz, but 2000 Hz is the supported standard. <https://documentation.beamng.com/beamng_tech/tools/cosimulationeditor/tight_coupling/>
- Beams transmit no twisting and cannot be bent, official [S]. <https://beamng.com/game/about/physics>

### 7.2 Node and beam counts

- "around 400 nodes and 4000 beams, all being simulated 2000 times per second" **[U]**: a store blurb seen as a search extract at <https://www.mobygames.com/game/84551>. It may date from early access.
- **About 4850 beams for the benchmark pickup [D].** From the figures in 7.3: beams = MBeams/s / (realtime factor x 2000 Hz x vehicles). Example: 100.899e6 / (10.3998 x 2000 x 1) = 4851. All five rows below that allow it give the same count. It assumes the 2000 Hz rate from 7.1 rather than proving it.
- No official node or beam count for current vehicles was found.

### 7.3 Vehicles in real time

Built-in "Banana bench", physics only with no rendering, <https://beamng.com/posts/1918048/> [S]. 100 % = real time.

| CPU | Vehicles | MBeams/s | Speed, % of real time |
|---|---|---|---|
| Core Ultra 9 275HX (v0.38.6.0, June 2026) | 1 | 100.899 | 1039.98 |
| same | 24 (peak throughput) | 879.867 | 377.87 |
| same | 40 | 808.315 | 208.29 |
| Ryzen 9 9950X3D, stock | 1 | 144.216 | 1486.46 |
| same, fresh boot | 16 | 1476.851 | 951.38 |
| same, earlier run | 40 | - | about 205 |

So a 2026 high-end CPU runs **40 pickups at about twice real time, physics only**. Cost per vehicle on one thread [D]: 1 / 10.40 = 96 ms of CPU per simulated second on the 275HX, and 1 / 14.86 = 67 ms on the 9950X3D.

In-game reports, older and including rendering, <https://beamng.com/threads/how-many-cores-is-beamng-optimised-for.37985/> (2017) [S]:

- One thread per vehicle (forum member).
- Staff: about 5 cars per core in the bench, aimed at 30 fps. "Realtime" in the bench means 20 fps.
- Users: i7-4790 8 cars; 4790K 9 cars before lag; i7-6500U 2 fine, more than 3 struggles.

**When comparing against BeamNG:** these numbers come from other machines, so they are context and not a baseline. Compare on the same machine using the in-repo baseline solver.

---

## 8. Gaps and traps

**Not found, so do not gate tests on these:**

1. Structural damping ratio of a trimmed body.
2. Kecman's closed-form moment-rotation curve.
3. A full measured data set for one 205/55R16 or 225/45R17 tyre: peak lateral friction, camber stiffness and tread shear stiffness.
4. Tyre friction on sand; cohesion and friction angle of snow.
5. A/B crush stiffness fitted to modern NCAP cars.
6. Official BeamNG node and beam counts, and in-game car counts on current CPUs.
7. Directly confirmed 0-100 km/h times and slalom speeds. The values in 2.2 are search extracts.

**Traps found while collecting:**

- NHTSA test 8545 has four identical acceleration files. Check for duplicates before using any test.
- Peak g depends strongly on the filter. Apply CFC60 to simulated pulses before comparing with section 1.
- Mean g by time and mean g by distance differ by about 15-26 %.
- BIW modes are far above full-vehicle modes (3.2).
- Cowper-Symonds constants for initial yield overstate crash energy (6.4).
