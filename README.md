[![GitHub Release](https://img.shields.io/github/release/nphung-sudo/zapret-openwrt)](https://github.com/nphung-sudo/zapret-openwrt/releases)
[![Github All Releases](https://img.shields.io/github/downloads/nphung-sudo/zapret-openwrt/total.svg)](https://github.com/nphung-sudo/zapret-openwrt/releases)

# zapret-openwrt (custom fork)

Customized & optimized OpenWrt packages (ipk/apk) for the [zapret](https://github.com/bol-van/zapret) anti-DPI utility, with LuCI web interface.

Bản fork tùy chỉnh và tối ưu của [remittor/zapret-openwrt](https://github.com/remittor/zapret-openwrt): gói OpenWrt cho công cụ chống DPI **zapret**, kèm giao diện quản lý LuCI.

> **Zapret is not a VPN! Zapret is an Anti-DPI utility!**
> Zapret không phải VPN. Lưu lượng vẫn đi thẳng ra Internet; zapret chỉ biến đổi gói tin để hệ thống DPI của nhà mạng không nhận diện được.

## Packages / Các gói

| Package | Mô tả |
|---|---|
| `zapret` | Gói chính: `nfqws`, `ip2net`, `mdig`, script khởi động, cấu hình mặc định, hostlist |
| `luci-app-zapret` | Giao diện web: **Services → Zapret** |

- OpenWrt 24.10: `.ipk`
- OpenWrt 25.x: `.apk` (thư mục `apk/` trong file ZIP)

## Installation / Cài đặt

1. Nếu từng cài zapret bằng `install_easy.sh`, chạy `/opt/zapret/uninstall_easy.sh` và xóa `/opt/zapret`.
2. Tải file ZIP đúng kiến trúc CPU của router tại [Releases](https://github.com/nphung-sudo/zapret-openwrt/releases).
   Kiểm tra kiến trúc: `cat /etc/openwrt_release | grep DISTRIB_ARCH`
3. **System → Software → Update lists...**, sau đó **Upload Package...** và cài lần lượt `zapret` rồi `luci-app-zapret`.
4. Đăng xuất, đăng nhập lại → mục **Services → Zapret** sẽ xuất hiện.
5. Sau mỗi lần thay đổi cấu hình, bấm **Restart**.

Hướng dẫn chi tiết (bản gốc): [wiki của remittor/zapret-openwrt](https://github.com/remittor/zapret-openwrt/wiki)

## Build

Build tự động bằng GitHub Actions (OpenWrt SDK):

- **Actions → build → Run workflow** để build thử, hoặc
- push tag dạng `v<version>` (vd. `v72.20260307`) để build và tạo release.

## Differences from upstream / Khác biệt so với bản gốc

- Build, release và updater trỏ về repo này thay vì repo gốc.
- Thêm chiến lược dựng sẵn `VN_Viettel` (LuCI: trang **Chiến lược** → **Áp dụng preset…**), dành cho mạng Viettel.
- Danh sách mặc định: `zapret-hosts-user.txt` chứa tên miền Steam; bỏ các tên miền, file fake và mẫu issue dành riêng cho Nga.
- Chiến lược mặc định (cài mới hoặc **Đặt lại cài đặt**) là `VN_Viettel`: chỉ đưa TCP 80/443 vào nfqws, mỗi kết nối 9 gói đầu (`TCP_PKT_OUT=9`); không đưa UDP/QUIC vào hàng đợi vì Steam không dùng QUIC.
- `TCP_PKT_OUT` phải lớn hơn 0: đặt 0 thì không có rule TCP nào được tạo và Steam vẫn bị chặn.
- Kết quả blockcheck trên Viettel (zapret1): HTTPS `multisplit --dpi-desync-split-pos=2` qua được; `multisplit` tách ở `sniext+4` không qua.
- Giao diện LuCI được làm lại thành 4 trang:
  - **Tổng quan**: chỉ để xem. Trạng thái, số liệu đọc từ `/proc` (gói qua nfqws, RAM, tải CPU), cấu hình đang chạy, mục "Cần chú ý" (ví dụ cổng được đưa vào hàng đợi mà chiến lược không dùng) kèm link sửa nhanh, và sự kiện gần đây lấy từ syslog.
  - **Chiến lược**: áp dụng preset bằng `apply-strat.sh`, script này chỉ ghi tham số, cổng và số gói của preset và giữ nguyên các cài đặt khác. Ngoài ra sửa được tham số nfqws, cổng và số gói.
  - **Cài đặt**: tab Điều khiển (khởi động/dừng, tự khởi động, chẩn đoán, cập nhật, đặt lại) cùng các tab cấu hình; mỗi cài đặt chỉ nằm ở một chỗ. Danh sách tên miền cần bỏ chặn ở tab Danh sách (dòng gợi ý ở Tổng quan mở thẳng tab này).
  - **Xem nhật ký**: nhật ký chi tiết của nfqws.

  Bản dịch tiếng Việt nằm ở `luci-app-zapret/po/vi`, build thành gói `luci-i18n-zapret-vi` (tự cài kèm khi cập nhật từ LuCI); chọn ngôn ngữ *Tiếng Việt* trong System → System → Language để dùng.

## Screenshots

![image](https://github.com/user-attachments/assets/b79940b3-6a0d-4310-bd58-e461be004397)

## Credits

- [bol-van/zapret](https://github.com/bol-van/zapret): tác giả công cụ zapret
- [remittor/zapret-openwrt](https://github.com/remittor/zapret-openwrt): tác giả gói OpenWrt và LuCI gốc ([donate](https://github.com/remittor/donate))

License: [MIT](LICENSE)
