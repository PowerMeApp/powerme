# RQ2 — Station Suggestion so với nearest compatible station

Nguồn: `rows.jsonl`

Delta = baseline − smart (phút; dương = smart nhanh hơn), chỉ trên request không `unavailable` (request thiếu tuyến, kể cả thiếu một phần, tính là unavailable và vẫn nằm trong n). Hoà = |delta| ≤ 1 phút (gồm mọi ca cùng trạm, vì cùng trạm thì delta = 0); thắng > +1, thua < −1. Chỉ số chính: Time until charging starts; chỉ số phụ: Time until charged. Thời gian cả hai bên tính theo trạng thái thật của kịch bản (chờ thật, trạm hỏng → đi vòng), không theo ước lượng của thuật toán gợi ý; khoảng tin cậy Wilson 95 % cho tỉ lệ thắng. Lái xe của cả hai bên theo thời gian tuyến Vietmap đã ghi; chỉ khi thiếu tuyến mới dùng đường thẳng BR-P41.

## quiet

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

