# RQ2 — Station Suggestion so với nearest compatible station

Nguồn: `seed-20261120/rows.jsonl`, `seed-20261121/rows.jsonl`, `seed-20261122/rows.jsonl`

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

