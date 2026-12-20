# HTRAM Monitor — Android APK (через GitHub Actions)

Ця папка містить готовий Capacitor-проєкт з нативним BLE-плагіном (`@capacitor-community/bluetooth-le`) для збірки справжнього `.apk` без встановлення Android Studio на ПК.

## Як отримати `.apk` через GitHub

1. Створіть новий репозиторій на [GitHub](https://github.com/new) (наприклад, `htram-android`).
2. Завантажте **вміст цієї папки `android-apk/`** у корінь нового репозиторію (важливо, щоб у корені репозиторію були `package.json`, `capacitor.config.json`, `src/`, `scripts/` та `.github/workflows/build-apk.yml`).
3. На GitHub перейдіть у вкладку **Actions** — збірка `Build Android APK` запуститься автоматично (або натисніть **Run workflow**).
4. Через 2–4 хвилини відкрийте завершений запуск і внизу в розділі **Artifacts** завантажте **`htram-monitor-debug-apk`**.
5. Розпакуйте архів, перекиньте `app-debug.apk` на Android-телефон і встановіть.
