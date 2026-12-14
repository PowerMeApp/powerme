# RQ2 — tóm tắt cuối (mỗi dòng = lần ghi × kịch bản)

Phút tiết kiệm = trạm gần nhất − gợi ý thông minh (dương = gợi ý sớm hơn), tính theo trạng thái thật của kịch bản. **start** = Time until charging starts (chỉ số chính); **finish** = Time until charged (chỉ số phụ). better / equal / worse: > +1 / trong ±1 / < −1 phút (cùng trạm luôn là equal). Thống kê trên n − unavailable request; request thiếu tuyến tính là unavailable. Đi vòng: số lần trạm được chọn hỏng thật, phải sang trạm khác.

| Lần ghi | Giờ ghi | Kịch bản | n | unavailable | start TB | start trung vị | start p90 | start better / equal / worse | finish TB | finish trung vị | finish p90 | finish better / equal / worse | đi vòng gợi ý / gần nhất |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| evening | 2026-12-13 21:21 – 22:06 | faulty | 1500 | 7 | 5.23 | 0 | 24.53 | 613 / 747 / 133 | 7.7 | 1.6 | 27.03 | 784 / 694 / 15 | 0 / 188 |
| evening | 2026-12-13 21:21 – 22:06 | peak | 1500 | 0 | 17.11 | 8.54 | 48.8 | 961 / 473 / 66 | 18.12 | 10.63 | 49.5 | 1007 / 463 / 30 | — |
| evening | 2026-12-13 21:21 – 22:06 | quiet | 1500 | 0 | 4.71 | 0 | 20.95 | 603 / 802 / 95 | 6.32 | 0.75 | 22.73 | 706 / 791 / 3 | — |
| peak-morning | 2026-12-14 07:00 – 08:26 | faulty | 1500 | 7 | 5.15 | 0 | 24.08 | 599 / 757 / 137 | 7.63 | 1.55 | 26.75 | 780 / 698 / 15 | 0 / 188 |
| peak-morning | 2026-12-14 07:00 – 08:26 | peak | 1500 | 0 | 16.98 | 8.34 | 48.78 | 953 / 481 / 66 | 17.99 | 10.54 | 49.46 | 999 / 472 / 29 | — |
| peak-morning | 2026-12-14 07:00 – 08:26 | quiet | 1500 | 0 | 4.65 | 0 | 20.47 | 602 / 826 / 72 | 6.27 | 0.39 | 22.61 | 704 / 793 / 3 | — |

Seed: 20261120 20261121 20261122. Commit harness lúc chạy: 8615e2e3.
