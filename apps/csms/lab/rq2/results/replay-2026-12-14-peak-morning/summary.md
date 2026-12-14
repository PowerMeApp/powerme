# RQ2 — Station Suggestion so với nearest compatible station

Nguồn: `faulty/seed-20261120/rows.jsonl`, `faulty/seed-20261121/rows.jsonl`, `faulty/seed-20261122/rows.jsonl`, `peak/seed-20261120/rows.jsonl`, `peak/seed-20261121/rows.jsonl`, `peak/seed-20261122/rows.jsonl`, `quiet/seed-20261120/rows.jsonl`, `quiet/seed-20261121/rows.jsonl`, `quiet/seed-20261122/rows.jsonl`

Delta = baseline − smart (phút; dương = smart nhanh hơn), chỉ trên request không `unavailable` (request thiếu tuyến, kể cả thiếu một phần, tính là unavailable và vẫn nằm trong n). Hoà = |delta| ≤ 1 phút (gồm mọi ca cùng trạm, vì cùng trạm thì delta = 0); thắng > +1, thua < −1. Chỉ số chính: Time until charging starts; chỉ số phụ: Time until charged. Thời gian cả hai bên tính theo trạng thái thật của kịch bản (chờ thật, trạm hỏng → đi vòng), không theo ước lượng của thuật toán gợi ý; khoảng tin cậy Wilson 95 % cho tỉ lệ thắng. Lái xe của cả hai bên theo thời gian tuyến Vietmap đã ghi; chỉ khi thiếu tuyến mới dùng đường thẳng BR-P41.

## faulty — gộp các seed

Request: **1500** · seed: 20261120, 20261121, 20261122 · `unavailable`: 7 (0.5 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 7 (do file ghi: 7) · cùng trạm: 626 · đi vòng: smart 0, baseline 188

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 1493 | 5.64 | 5.45 | 9.38 |
| Time until charging starts | baseline | 1493 | 10.8 | 6.41 | 30.91 |
| Time until charging starts | delta | 1493 | 5.15 | 0 | 24.08 |
| Time until charged | smart | 1493 | 23.68 | 23.57 | 29.08 |
| Time until charged | baseline | 1493 | 31.3 | 27.21 | 52.22 |
| Time until charged | delta | 1493 | 7.63 | 1.55 | 26.75 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 1493 | 599 | 757 | 137 | 40.1 % [37.7 %, 42.6 %] |
| Time until charged | 1493 | 780 | 698 | 15 | 52.2 % [49.7 %, 54.8 %] |

### faulty — seed 20261120

Request: **500** · seed: 20261120 · `unavailable`: 4 (0.8 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 4 (do file ghi: 4) · cùng trạm: 226 · đi vòng: smart 0, baseline 63

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 496 | 5.56 | 5.42 | 9.25 |
| Time until charging starts | baseline | 496 | 10.71 | 6.33 | 31.18 |
| Time until charging starts | delta | 496 | 5.15 | 0 | 25.22 |
| Time until charged | smart | 496 | 23.82 | 23.69 | 29.18 |
| Time until charged | baseline | 496 | 31.33 | 27.05 | 51.71 |
| Time until charged | delta | 496 | 7.5 | 0.95 | 28.01 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 496 | 189 | 267 | 40 | 38.1 % [33.9 %, 42.5 %] |
| Time until charged | 496 | 247 | 246 | 3 | 49.8 % [45.4 %, 54.2 %] |

### faulty — seed 20261121

Request: **500** · seed: 20261121 · `unavailable`: 2 (0.4 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 2 (do file ghi: 2) · cùng trạm: 199 · đi vòng: smart 0, baseline 54

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 498 | 5.7 | 5.53 | 9.73 |
| Time until charging starts | baseline | 498 | 10.73 | 6.45 | 30.42 |
| Time until charging starts | delta | 498 | 5.03 | 0 | 23.15 |
| Time until charged | smart | 498 | 23.49 | 23.44 | 29.01 |
| Time until charged | baseline | 498 | 30.96 | 26.8 | 52.28 |
| Time until charged | delta | 498 | 7.48 | 1.6 | 26.63 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 498 | 208 | 239 | 51 | 41.8 % [37.5 %, 46.1 %] |
| Time until charged | 498 | 267 | 226 | 5 | 53.6 % [49.2 %, 57.9 %] |

### faulty — seed 20261122

Request: **500** · seed: 20261122 · `unavailable`: 1 (0.2 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 1 (do file ghi: 1) · cùng trạm: 201 · đi vòng: smart 0, baseline 71

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 499 | 5.67 | 5.45 | 9.38 |
| Time until charging starts | baseline | 499 | 10.95 | 6.41 | 32.88 |
| Time until charging starts | delta | 499 | 5.28 | 0 | 25.63 |
| Time until charged | smart | 499 | 23.72 | 23.57 | 28.99 |
| Time until charged | baseline | 499 | 31.62 | 27.99 | 52.41 |
| Time until charged | delta | 499 | 7.9 | 1.87 | 26.92 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 499 | 202 | 251 | 46 | 40.5 % [36.3 %, 44.8 %] |
| Time until charged | 499 | 266 | 226 | 7 | 53.3 % [48.9 %, 57.6 %] |

## peak — gộp các seed

Request: **1500** · seed: 20261120, 20261121, 20261122 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 430 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 1500 | 8.5 | 7.47 | 13.58 |
| Time until charging starts | baseline | 1500 | 25.48 | 18.83 | 57.33 |
| Time until charging starts | delta | 1500 | 16.98 | 8.34 | 48.78 |
| Time until charged | smart | 1500 | 27.16 | 26.02 | 34.61 |
| Time until charged | baseline | 1500 | 45.15 | 39.82 | 76.4 |
| Time until charged | delta | 1500 | 17.99 | 10.54 | 49.46 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 1500 | 953 | 481 | 66 | 63.5 % [61.1 %, 65.9 %] |
| Time until charged | 1500 | 999 | 472 | 29 | 66.6 % [64.2 %, 68.9 %] |

### peak — seed 20261120

Request: **500** · seed: 20261120 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 159 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 8.62 | 7.6 | 13.32 |
| Time until charging starts | baseline | 500 | 24.38 | 17.39 | 56.47 |
| Time until charging starts | delta | 500 | 15.76 | 7.34 | 47.1 |
| Time until charged | smart | 500 | 27.3 | 26.2 | 34.28 |
| Time until charged | baseline | 500 | 43.89 | 37.54 | 75.31 |
| Time until charged | delta | 500 | 16.6 | 8.4 | 47.45 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 304 | 177 | 19 | 60.8 % [56.5 %, 65.0 %] |
| Time until charged | 500 | 318 | 174 | 8 | 63.6 % [59.3 %, 67.7 %] |

### peak — seed 20261121

Request: **500** · seed: 20261121 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 131 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 8.4 | 7.28 | 13.88 |
| Time until charging starts | baseline | 500 | 26.25 | 19.47 | 58.43 |
| Time until charging starts | delta | 500 | 17.85 | 10.13 | 49.53 |
| Time until charged | smart | 500 | 26.96 | 25.74 | 34.65 |
| Time until charged | baseline | 500 | 45.91 | 40.65 | 77.09 |
| Time until charged | delta | 500 | 18.95 | 12.35 | 49.53 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 328 | 151 | 21 | 65.6 % [61.3 %, 69.6 %] |
| Time until charged | 500 | 346 | 149 | 5 | 69.2 % [65.0 %, 73.1 %] |

### peak — seed 20261122

Request: **500** · seed: 20261122 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 140 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 8.48 | 7.48 | 13.98 |
| Time until charging starts | baseline | 500 | 25.81 | 19.97 | 57.37 |
| Time until charging starts | delta | 500 | 17.33 | 8.23 | 48.65 |
| Time until charged | smart | 500 | 27.22 | 26.27 | 34.72 |
| Time until charged | baseline | 500 | 45.65 | 42.26 | 77.09 |
| Time until charged | delta | 500 | 18.43 | 11.35 | 49.74 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 321 | 153 | 26 | 64.2 % [59.9 %, 68.3 %] |
| Time until charged | 500 | 335 | 149 | 16 | 67.0 % [62.8 %, 71.0 %] |

## quiet — gộp các seed

Request: **1500** · seed: 20261120, 20261121, 20261122 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 746 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 1500 | 5.35 | 5.13 | 9.25 |
| Time until charging starts | baseline | 1500 | 10 | 5.78 | 26.32 |
| Time until charging starts | delta | 1500 | 4.65 | 0 | 20.47 |
| Time until charged | smart | 1500 | 23.41 | 23.38 | 29.2 |
| Time until charged | baseline | 1500 | 29.68 | 26.3 | 47.46 |
| Time until charged | delta | 1500 | 6.27 | 0.39 | 22.61 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 1500 | 602 | 826 | 72 | 40.1 % [37.7 %, 42.6 %] |
| Time until charged | 1500 | 704 | 793 | 3 | 46.9 % [44.4 %, 49.5 %] |

### quiet — seed 20261120

Request: **500** · seed: 20261120 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 269 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 5.32 | 5.1 | 9.25 |
| Time until charging starts | baseline | 500 | 9.59 | 5.53 | 24.15 |
| Time until charging starts | delta | 500 | 4.27 | 0 | 20.47 |
| Time until charged | smart | 500 | 23.61 | 23.49 | 29.46 |
| Time until charged | baseline | 500 | 29.1 | 25.89 | 44.95 |
| Time until charged | delta | 500 | 5.49 | 0 | 21.2 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 185 | 298 | 17 | 37.0 % [32.9 %, 41.3 %] |
| Time until charged | 500 | 211 | 288 | 1 | 42.2 % [37.9 %, 46.6 %] |

### quiet — seed 20261121

Request: **500** · seed: 20261121 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 222 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 5.36 | 5.13 | 9.6 |
| Time until charging starts | baseline | 500 | 10.79 | 5.83 | 31.3 |
| Time until charging starts | delta | 500 | 5.43 | 0 | 24.68 |
| Time until charged | smart | 500 | 23.16 | 23.15 | 28.71 |
| Time until charged | baseline | 500 | 30.45 | 26.7 | 50.63 |
| Time until charged | delta | 500 | 7.29 | 1.6 | 25.96 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 230 | 242 | 28 | 46.0 % [41.7 %, 50.4 %] |
| Time until charged | 500 | 266 | 233 | 1 | 53.2 % [48.8 %, 57.5 %] |

### quiet — seed 20261122

Request: **500** · seed: 20261122 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 255 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 5.38 | 5.02 | 9.25 |
| Time until charging starts | baseline | 500 | 9.63 | 5.53 | 24.13 |
| Time until charging starts | delta | 500 | 4.26 | 0 | 17.3 |
| Time until charged | smart | 500 | 23.45 | 23.24 | 29.23 |
| Time until charged | baseline | 500 | 29.48 | 26.3 | 46.85 |
| Time until charged | delta | 500 | 6.03 | 0 | 20.78 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 187 | 286 | 27 | 37.4 % [33.3 %, 41.7 %] |
| Time until charged | 500 | 227 | 272 | 1 | 45.4 % [41.1 %, 49.8 %] |

