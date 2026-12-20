# Quy tắc độ ưu tiên và SLA — SLA theo độ ưu tiên

Chỉ có 3 độ ưu tiên: `high` (Cao), `medium` (Trung bình), `low` (Thấp). Không tạo thêm mức ưu tiên và không dùng trạng thái để thể hiện mức khẩn cấp.

`dueAt` = `createdAt` + số giờ SLA. SLA tính theo giờ đồng hồ liên tục, kể cả ban đêm và cuối tuần; hệ thống không dùng lịch giờ hành chính.

| Độ ưu tiên | SLA | Cách tính dueAt | Dùng khi |
|---|---:|---|---|
| Cao (`high`) | 4 giờ | createdAt + 4 giờ | Nguy cơ an toàn thực phẩm thực tế hoặc sắp xảy ra, sự cố chuỗi lạnh, rủi ro an toàn nghiêm trọng, hoặc sự cố vận hành ảnh hưởng rộng hay gấp về thời gian |
| Trung bình (`medium`) | 24 giờ | createdAt + 24 giờ | Công việc vận hành, tài khoản, chứng từ, nghỉ phép hoặc thiết bị cần xử lý kịp thời nhưng không có bằng chứng tác động mức Cao |
| Thấp (`low`) | 72 giờ | createdAt + 72 giờ | Yêu cầu thường lệ, ảnh hưởng hạn chế, có phương án tạm, không có rủi ro an toàn sản phẩm hay hạn tuân thủ |

Ví dụ: ticket Cao tạo lúc 07:00 ngày 16/12 (giờ Việt Nam) có hạn 11:00 cùng ngày; ticket Trung bình tạo cùng lúc có hạn 07:00 ngày 17/12; ticket Thấp có hạn 07:00 ngày 19/12.

SLA là mục tiêu phản hồi/xử lý thể hiện bằng `dueAt`. SLA không chứng minh công việc đã bắt đầu hay sản phẩm an toàn để xuất. Category không tự quyết định độ ưu tiên.
