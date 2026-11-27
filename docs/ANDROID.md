# نسخه اندروید (PWA + TWA)

سامانه از نسخه 1.11 یک **Progressive Web App** کامل است و نسخه اندروید از همین فناوری ساخته می‌شود؛ یعنی یک کد واحد برای وب و موبایل.

## ۱) نصب مستقیم از مرورگر (بدون فایل APK)

روی آدرس **HTTPS** سامانه، صفحه ورود کارت «نسخه اندروید» را نشان می‌دهد:

- در Chrome اندروید دکمه «نصب برنامه» پنجره نصب را باز می‌کند؛ Chrome یک **WebAPK** واقعی می‌سازد (آیکن، اجرای تمام‌صفحه، نمایش در لیست برنامه‌ها).
- در iOS راهنمای «Add to Home Screen» نمایش داده می‌شود.
- اگر کاربر کارت را ببندد، تا ۱۴ روز دوباره نمایش داده نمی‌شود.

اجزای PWA:

| مسیر | توضیح |
|---|---|
| `/manifest.webmanifest` | نام سازمان از تنظیمات خوانده می‌شود؛ آیکن‌ها در `/img/pwa/` |
| `/sw.js` | Service Worker: فایل‌های ایستا را کش می‌کند، **هرگز** API، صفحات پرداخت یا HTML احراز هویت‌شده را کش نمی‌کند؛ در قطعی شبکه `offline.html` |
| `/js/theme-boot.js` | اعمال حالت روشن/تیره قبل از رندر |

> Service Worker فقط در Secure Context (HTTPS یا localhost) فعال می‌شود.

## ۲) ساخت فایل APK/AAB با Trusted Web Activity

برای انتشار در مارکت (کافه‌بازار، مایکت، Google Play) یا توزیع داخلی APK:

```bash
npm i -g @bubblewrap/cli          # نیازمند JDK 17 و Android SDK (Bubblewrap خودش نصب می‌کند)
cd android
# host و آدرس‌های داخل twa-manifest.json را به دامنه واقعی تغییر دهید
bubblewrap init --manifest https://YOUR-DOMAIN/manifest.webmanifest   # یا: bubblewrap update
bubblewrap build                   # خروجی: app-release-signed.apk و app-release-bundle.aab
bubblewrap fingerprint list        # SHA-256 کلید امضا
```

سپس در `.env` سرور:

```env
ANDROID_TWA_PACKAGE=ir.foodmood.app
ANDROID_TWA_SHA256=AA:BB:...:FF          # چند مقدار با کاما
ANDROID_APK_URL=/downloads/foodmood.apk  # اختیاری: لینک دانلود مستقیم در صفحه ورود (مسیر داخلی .apk یا https)
```

- `/.well-known/assetlinks.json` از همین متغیرها ساخته می‌شود تا برنامه بدون نوار آدرس (تمام‌صفحه) اجرا شود.
- با تنظیم `ANDROID_APK_URL`، در راهنمای نصب صفحه ورود دکمه «دانلود مستقیم فایل APK» هم نمایش داده می‌شود.
- **فایل keystore و رمز آن را هرگز در گیت قرار ندهید** (`android/*.keystore` در `.gitignore` است).

نسخه برنامه اندروید (`appVersionName` / `appVersionCode`) را هم‌زمان با نسخه سامانه بالا ببرید.
