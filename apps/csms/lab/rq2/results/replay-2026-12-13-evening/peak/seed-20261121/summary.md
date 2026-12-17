# RQ2 — Station Suggestion so với nearest compatible station

Nguồn: `rows.jsonl`

Delta = baseline − smart (phút; dương = smart nhanh hơn), chỉ trên request không `unavailable` (request thiếu tuyến, kể cả thiếu một phần, tính là unavailable và vẫn nằm trong n). Hoà = |delta| ≤ 1 phút (gồm mọi ca cùng trạm, vì cùng trạm thì delta = 0); thắng > +1, thua < −1. Chỉ số chính: Time until charging starts; chỉ số phụ: Time until charged. Thời gian cả hai bên tính theo trạng thái thật của kịch bản (chờ thật, trạm hỏng → đi vòng), không theo ước lượng của thuật toán gợi ý; khoảng tin cậy Wilson 95 % cho tỉ lệ thắng. Lái xe của cả hai bên theo thời gian tuyến Vietmap đã ghi; chỉ khi thiếu tuyến mới dùng đường thẳng BR-P41.

## peak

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

