# RQ2 — Station Suggestion so với nearest compatible station

Nguồn: `rows.jsonl`

Delta = baseline − smart (phút; dương = smart nhanh hơn), chỉ trên request không `unavailable` (request thiếu tuyến, kể cả thiếu một phần, tính là unavailable và vẫn nằm trong n). Hoà = |delta| ≤ 1 phút (gồm mọi ca cùng trạm, vì cùng trạm thì delta = 0); thắng > +1, thua < −1. Chỉ số chính: Time until charging starts; chỉ số phụ: Time until charged. Thời gian cả hai bên tính theo trạng thái thật của kịch bản (chờ thật, trạm hỏng → đi vòng), không theo ước lượng của thuật toán gợi ý; khoảng tin cậy Wilson 95 % cho tỉ lệ thắng. Lái xe của cả hai bên theo thời gian tuyến Vietmap đã ghi; chỉ khi thiếu tuyến mới dùng đường thẳng BR-P41.

## peak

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

