# PayVerify Android SMS Forwarder

Kotlin + Jetpack Compose + Room + WorkManager app that listens for incoming Telebirr (`127`) and CBE (`CBE`) SMS messages, uploads them to your PayVerify server (`/api/v1/device/sms`), and lets you check any exact transaction number right on the phone.

## Build & Install with Android Studio

1. Open **Android Studio** → **Open** → select the **`android`** folder from this project.
2. Wait for Gradle Sync to finish (it will install/download the required Android SDK 35 & dependencies automatically).
3. Plug in your Android phone with **USB Debugging** enabled (or build an APK via **Build → Build Bundle(s) / APK(s) → Build APK(s)** and copy `app-debug.apk` to your phone).
4. Press **Run ▶** to install **PayVerify SMS Forwarder** onto your phone.

## Connect the Phone to PayVerify

1. Open **PayVerify** in your browser → go to **Projects** → copy the project's **Android Pairing Code** (`PV-ANDR-...`).
2. Open **PayVerify SMS Forwarder** on your Android phone → grant **SMS**, **Notification**, and **Battery Optimization** permissions.
3. On the **Setup** tab:
   - Enter your **Server URL** (your PayVerify Shared App URL, e.g. `https://...run.app`).
   - *(Optional)* Copy **This Phone's Device ID** (`pv-dev-...`) and paste it into **Authorized Android Device IDs** in the project settings on the website.
   - Enter the **Pairing Code** (`PV-ANDR-...`) and tap **Pair Phone**.
   - Keep **Allowed Sender IDs** as `127,CBE`.
   - Tap **Save & Continue**.
4. Use the **Check exact transaction number** box on the **Status & SMS** tab anytime to verify whether a specific transfer code (e.g. `DLH8PHHON2`) was received and sent to the server.
