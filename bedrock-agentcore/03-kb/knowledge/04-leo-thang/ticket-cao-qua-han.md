# Quy tắc leo thang (escalate) — Ticket ưu tiên Cao đã quá hạn

**Leo thang khi** `priority` là `high`, `isOverdue` là true và trạng thái là `open` hoặc `in-progress`. SLA mức Cao là 4 giờ tính từ `createdAt`; quá hạn bắt đầu ngay sau `dueAt`. Ticket `done` không bị quá hạn.

**Phải làm.**
- Báo ngay cho người đang xử lý và trưởng bộ phận phụ trách (bảng bên dưới), kèm `createdAt`, `dueAt`, trạng thái hiện tại, thời gian đã trễ, tác động đến kinh doanh/sản phẩm và hành động đã xác minh gần nhất.
- Nếu đã có người đang xử lý, giữ `in-progress` và thống nhất mốc kiểm tra tiếp theo cùng hỗ trợ cần thiết. Nếu chưa có ai nhận, phải có người nhận ngay.
- Xem lại xem việc còn lại có ảnh hưởng an toàn thực phẩm, chuỗi lạnh, nhiều địa điểm hoặc lô hàng không. Nếu có, áp dụng thêm quy tắc leo thang cụ thể đó.
- Không sửa `dueAt`, không đặt lại `createdAt`, không tự tạo SLA mới, không đặt `done` chỉ để xóa trạng thái quá hạn. Người mới nhận hay phương án tạm không xóa được việc đã vi phạm SLA.

**Trưởng bộ phận nhận leo thang theo category.**

| Category | Trưởng bộ phận |
|---|---|
| technical | Trưởng phòng Kỹ thuật — Võ Minh Quân (vo.minh.quan@demo.local) |
| business | Trưởng phòng Kế hoạch — Nguyễn Văn An (nguyen.van.an@demo.local) |
| account | Trưởng nhóm Hệ thống và Cloud — Đỗ Thanh Mai (do.thanh.mai@demo.local) |
| leave | Trưởng phòng Nhân sự — Lý Kim Ngân (ly.kim.ngan@demo.local) |
| device | Trưởng phòng Kỹ thuật — Võ Minh Quân (vo.minh.quan@demo.local) |
