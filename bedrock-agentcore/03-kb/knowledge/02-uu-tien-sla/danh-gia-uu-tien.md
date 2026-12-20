# Quy tắc độ ưu tiên và SLA — Đánh giá và đề xuất độ ưu tiên

Đánh giá độ ưu tiên theo bằng chứng về tác động và mức độ gấp, không chỉ theo lời người yêu cầu. Xem xét: an toàn người tiêu dùng, rủi ro pháp lý hoặc chứng nhận, sản phẩm bị ảnh hưởng, số dây chuyền và địa điểm bị ảnh hưởng, có phương án tạm an toàn hay không, và `dueAt` hiện tại.

| Bằng chứng trong ticket | Đề xuất | Cách xử lý |
|---|---|---|
| Nghi nhiễm bẩn, chất gây dị ứng hoặc sai nhãn; sự cố chuỗi lạnh chưa được đánh giá; nguy hiểm an toàn nghiêm trọng; sự cố đe dọa nhiều địa điểm hoặc lô hàng sắp xuất | Cao | Leo thang ngay theo tài liệu 04-leo-thang; giữ `in-progress` khi chưa đánh giá hoặc cô lập xong |
| Sự cố vận hành tại một địa điểm, yêu cầu tài khoản thông thường, thiếu chứng từ, nghỉ phép hoặc thiết bị có tác động hạn chế | Trung bình | Áp dụng hướng dẫn xử lý theo category, làm việc theo `dueAt` hiện có |
| Việc cung ứng, hành chính, bảo trì thường lệ không có tác động tức thời | Thấp | Xếp vào hàng đợi bình thường, giữ SLA 72 giờ |

Chỉ đề xuất độ ưu tiên khác khi có bằng chứng. Ghi đề xuất, lý do và trích dẫn quy tắc vào `aiSuggestion`. Không hạ độ ưu tiên chỉ vì ticket đã cũ hoặc đã quá hạn. Đề xuất không làm thay đổi SLA.
