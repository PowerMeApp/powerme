# RQ2 — Station Suggestion so với nearest compatible station

Nguồn: `faulty/seed-20261120/rows.jsonl`, `faulty/seed-20261121/rows.jsonl`, `faulty/seed-20261122/rows.jsonl`, `peak/seed-20261120/rows.jsonl`, `peak/seed-20261121/rows.jsonl`, `peak/seed-20261122/rows.jsonl`, `quiet/seed-20261120/rows.jsonl`, `quiet/seed-20261121/rows.jsonl`, `quiet/seed-20261122/rows.jsonl`

Delta = baseline − smart (phút; dương = smart nhanh hơn), chỉ trên request không `unavailable` (request thiếu tuyến, kể cả thiếu một phần, tính là unavailable và vẫn nằm trong n). Hoà = |delta| ≤ 1 phút (gồm mọi ca cùng trạm, vì cùng trạm thì delta = 0); thắng > +1, thua < −1. Chỉ số chính: Time until charging starts; chỉ số phụ: Time until charged. Thời gian cả hai bên tính theo trạng thái thật của kịch bản (chờ thật, trạm hỏng → đi vòng), không theo ước lượng của thuật toán gợi ý; khoảng tin cậy Wilson 95 % cho tỉ lệ thắng. Lái xe của cả hai bên theo thời gian tuyến Vietmap đã ghi; chỉ khi thiếu tuyến mới dùng đường thẳng BR-P41.

## faulty — gộp các seed

Request: **1500** · seed: 20261120, 20261121, 20261122 · `unavailable`: 7 (0.5 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 7 (do file ghi: 7) · cùng trạm: 623 · đi vòng: smart 0, baseline 188

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 1493 | 5.43 | 5.18 | 8.75 |
| Time until charging starts | baseline | 1493 | 10.66 | 6.33 | 30.7 |
| Time until charging starts | delta | 1493 | 5.23 | 0 | 24.53 |
| Time until charged | smart | 1493 | 23.46 | 23.38 | 28.72 |
| Time until charged | baseline | 1493 | 31.16 | 27.13 | 52.17 |
| Time until charged | delta | 1493 | 7.7 | 1.6 | 27.03 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 1493 | 613 | 747 | 133 | 41.1 % [38.6 %, 43.6 %] |
| Time until charged | 1493 | 784 | 694 | 15 | 52.5 % [50.0 %, 55.0 %] |

### faulty — seed 20261120

Request: **500** · seed: 20261120 · `unavailable`: 4 (0.8 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 4 (do file ghi: 4) · cùng trạm: 222 · đi vòng: smart 0, baseline 63

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 496 | 5.36 | 5.18 | 8.73 |
| Time until charging starts | baseline | 496 | 10.57 | 6.33 | 31.1 |
| Time until charging starts | delta | 496 | 5.21 | 0 | 25.08 |
| Time until charged | smart | 496 | 23.63 | 23.62 | 28.78 |
| Time until charged | baseline | 496 | 31.19 | 26.81 | 51.72 |
| Time until charged | delta | 496 | 7.56 | 1.3 | 27.55 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 496 | 194 | 262 | 40 | 39.1 % [34.9 %, 43.5 %] |
| Time until charged | 496 | 249 | 243 | 4 | 50.2 % [45.8 %, 54.6 %] |

### faulty — seed 20261121

Request: **500** · seed: 20261121 · `unavailable`: 2 (0.4 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 2 (do file ghi: 2) · cùng trạm: 196 · đi vòng: smart 0, baseline 54

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 498 | 5.47 | 5.23 | 9.6 |
| Time until charging starts | baseline | 498 | 10.58 | 6.43 | 30 |
| Time until charging starts | delta | 498 | 5.1 | 0 | 23.23 |
| Time until charged | smart | 498 | 23.26 | 23.19 | 28.66 |
| Time until charged | baseline | 498 | 30.81 | 26.62 | 52.16 |
| Time until charged | delta | 498 | 7.55 | 1.74 | 26.57 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 498 | 212 | 237 | 49 | 42.6 % [38.3 %, 47.0 %] |
| Time until charged | 498 | 268 | 225 | 5 | 53.8 % [49.4 %, 58.1 %] |

### faulty — seed 20261122

Request: **500** · seed: 20261122 · `unavailable`: 1 (0.2 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 1 (do file ghi: 1) · cùng trạm: 205 · đi vòng: smart 0, baseline 71

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 499 | 5.45 | 5.15 | 8.72 |
| Time until charging starts | baseline | 499 | 10.82 | 6.41 | 32.9 |
| Time until charging starts | delta | 499 | 5.37 | 0 | 25.67 |
| Time until charged | smart | 499 | 23.5 | 23.37 | 28.63 |
| Time until charged | baseline | 499 | 31.49 | 27.63 | 52.3 |
| Time until charged | delta | 499 | 7.99 | 1.8 | 27.03 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 499 | 207 | 248 | 44 | 41.5 % [37.2 %, 45.9 %] |
| Time until charged | 499 | 267 | 226 | 6 | 53.5 % [49.1 %, 57.8 %] |

## peak — gộp các seed

Request: **1500** · seed: 20261120, 20261121, 20261122 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 420 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 1500 | 8.25 | 7.2 | 13.32 |
| Time until charging starts | baseline | 1500 | 25.35 | 18.67 | 57.28 |
| Time until charging starts | delta | 1500 | 17.11 | 8.54 | 48.8 |
| Time until charged | smart | 1500 | 26.91 | 25.75 | 34.47 |
| Time until charged | baseline | 1500 | 45.03 | 39.8 | 76.32 |
| Time until charged | delta | 1500 | 18.12 | 10.63 | 49.5 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 1500 | 961 | 473 | 66 | 64.1 % [61.6 %, 66.5 %] |
| Time until charged | 1500 | 1007 | 463 | 30 | 67.1 % [64.7 %, 69.5 %] |

### peak — seed 20261120

Request: **500** · seed: 20261120 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 154 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 8.36 | 7.4 | 13.07 |
| Time until charging starts | baseline | 500 | 24.25 | 17.22 | 56.37 |
| Time until charging starts | delta | 500 | 15.9 | 7.38 | 47.47 |
| Time until charged | smart | 500 | 27.03 | 25.96 | 34.11 |
| Time until charged | baseline | 500 | 43.76 | 37.47 | 75.44 |
| Time until charged | delta | 500 | 16.73 | 8.83 | 47.69 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 306 | 173 | 21 | 61.2 % [56.9 %, 65.4 %] |
| Time until charged | 500 | 320 | 170 | 10 | 64.0 % [59.7 %, 68.1 %] |

### peak — seed 20261121

Request: **500** · seed: 20261121 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 129 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 8.15 | 6.95 | 13.32 |
| Time until charging starts | baseline | 500 | 26.12 | 19.36 | 58.37 |
| Time until charging starts | delta | 500 | 17.97 | 10.14 | 49.53 |
| Time until charged | smart | 500 | 26.7 | 25.44 | 34.87 |
| Time until charged | baseline | 500 | 45.77 | 40.63 | 76.65 |
| Time until charged | delta | 500 | 19.07 | 12.13 | 49.83 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 332 | 145 | 23 | 66.4 % [62.1 %, 70.4 %] |
| Time until charged | 500 | 351 | 142 | 7 | 70.2 % [66.0 %, 74.0 %] |

### peak — seed 20261122

Request: **500** · seed: 20261122 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 137 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 8.23 | 6.95 | 13.55 |
| Time until charging starts | baseline | 500 | 25.69 | 19.84 | 57.28 |
| Time until charging starts | delta | 500 | 17.46 | 8.3 | 48.83 |
| Time until charged | smart | 500 | 26.98 | 25.91 | 34.75 |
| Time until charged | baseline | 500 | 45.54 | 42.12 | 76.35 |
| Time until charged | delta | 500 | 18.56 | 11.29 | 49.87 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 323 | 155 | 22 | 64.6 % [60.3 %, 68.7 %] |
| Time until charged | 500 | 336 | 151 | 13 | 67.2 % [63.0 %, 71.2 %] |

## quiet — gộp các seed

Request: **1500** · seed: 20261120, 20261121, 20261122 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 728 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 1500 | 5.17 | 4.98 | 8.5 |
| Time until charging starts | baseline | 1500 | 9.88 | 5.43 | 26.32 |
| Time until charging starts | delta | 1500 | 4.71 | 0 | 20.95 |
| Time until charged | smart | 1500 | 23.22 | 23.15 | 28.75 |
| Time until charged | baseline | 1500 | 29.55 | 26.13 | 47.44 |
| Time until charged | delta | 1500 | 6.32 | 0.75 | 22.73 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 1500 | 603 | 802 | 95 | 40.2 % [37.7 %, 42.7 %] |
| Time until charged | 1500 | 706 | 791 | 3 | 47.1 % [44.6 %, 49.6 %] |

### quiet — seed 20261120

Request: **500** · seed: 20261120 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 262 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 5.14 | 5.02 | 8.5 |
| Time until charging starts | baseline | 500 | 9.46 | 5.42 | 24.13 |
| Time until charging starts | delta | 500 | 4.33 | 0 | 20.9 |
| Time until charged | smart | 500 | 23.43 | 23.42 | 29.02 |
| Time until charged | baseline | 500 | 28.97 | 25.62 | 44.74 |
| Time until charged | delta | 500 | 5.54 | 0 | 21.31 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 186 | 290 | 24 | 37.2 % [33.1 %, 41.5 %] |
| Time until charged | 500 | 212 | 287 | 1 | 42.4 % [38.1 %, 46.8 %] |

### quiet — seed 20261121

Request: **500** · seed: 20261121 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 217 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 5.17 | 4.95 | 8.75 |
| Time until charging starts | baseline | 500 | 10.65 | 5.8 | 31.08 |
| Time until charging starts | delta | 500 | 5.48 | 0 | 24.93 |
| Time until charged | smart | 500 | 22.97 | 22.98 | 28.33 |
| Time until charged | baseline | 500 | 30.31 | 26.51 | 50.59 |
| Time until charged | delta | 500 | 7.34 | 1.6 | 25.97 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 230 | 235 | 35 | 46.0 % [41.7 %, 50.4 %] |
| Time until charged | 500 | 267 | 232 | 1 | 53.4 % [49.0 %, 57.7 %] |

### quiet — seed 20261122

Request: **500** · seed: 20261122 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 249 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 5.2 | 4.95 | 8.5 |
| Time until charging starts | baseline | 500 | 9.52 | 5.4 | 23.98 |
| Time until charging starts | delta | 500 | 4.31 | 0 | 17.82 |
| Time until charged | smart | 500 | 23.27 | 23.06 | 28.93 |
| Time until charged | baseline | 500 | 29.36 | 26.24 | 46.67 |
| Time until charged | delta | 500 | 6.09 | 0.2 | 21.2 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 187 | 277 | 36 | 37.4 % [33.3 %, 41.7 %] |
| Time until charged | 500 | 227 | 272 | 1 | 45.4 % [41.1 %, 49.8 %] |

