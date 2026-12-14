# RQ2 — Station Suggestion so với nearest compatible station

Nguồn: `seed-20261120/rows.jsonl`, `seed-20261121/rows.jsonl`, `seed-20261122/rows.jsonl`

Delta = baseline − smart (phút; dương = smart nhanh hơn), chỉ trên request không `unavailable` (request thiếu tuyến, kể cả thiếu một phần, tính là unavailable và vẫn nằm trong n). Hoà = |delta| ≤ 1 phút (gồm mọi ca cùng trạm, vì cùng trạm thì delta = 0); thắng > +1, thua < −1. Chỉ số chính: Time until charging starts; chỉ số phụ: Time until charged. Thời gian cả hai bên tính theo trạng thái thật của kịch bản (chờ thật, trạm hỏng → đi vòng), không theo ước lượng của thuật toán gợi ý; khoảng tin cậy Wilson 95 % cho tỉ lệ thắng. Lái xe của cả hai bên theo thời gian tuyến Vietmap đã ghi; chỉ khi thiếu tuyến mới dùng đường thẳng BR-P41.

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

