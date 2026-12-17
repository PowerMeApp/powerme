# RQ2 — Station Suggestion so với nearest compatible station

Nguồn: `rows.jsonl`

Delta = baseline − smart (phút; dương = smart nhanh hơn), chỉ trên request không `unavailable` (request thiếu tuyến, kể cả thiếu một phần, tính là unavailable và vẫn nằm trong n). Hoà = |delta| ≤ 1 phút (gồm mọi ca cùng trạm, vì cùng trạm thì delta = 0); thắng > +1, thua < −1. Chỉ số chính: Time until charging starts; chỉ số phụ: Time until charged. Thời gian cả hai bên tính theo trạng thái thật của kịch bản (chờ thật, trạm hỏng → đi vòng), không theo ước lượng của thuật toán gợi ý; khoảng tin cậy Wilson 95 % cho tỉ lệ thắng. Lái xe của cả hai bên theo thời gian tuyến Vietmap đã ghi; chỉ khi thiếu tuyến mới dùng đường thẳng BR-P41.

## faulty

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

