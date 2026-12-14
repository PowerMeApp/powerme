# RQ2 — Station Suggestion so với nearest compatible station

Nguồn: `seed-20261120/rows.jsonl`, `seed-20261121/rows.jsonl`, `seed-20261122/rows.jsonl`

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

