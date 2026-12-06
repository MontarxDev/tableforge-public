# Install Tableforge on Android (free, no Play Store needed)

Takes about 2 minutes. You need an Android phone (Android 6 or newer) and the host's invite.

## 1. Download
On your phone, open the latest release page and tap **`Tableforge-<version>.apk`**:
https://github.com/MontarxDev/tableforge/releases/latest

> The repo is private. Signed in to GitHub with access, you can download directly. Otherwise ask the host to send you the APK file (by message, Drive or USB).

## 2. Allow the install (one time)
1. When the download finishes, tap **Open** (or open it from **Files › Downloads**).
2. Android says the browser isn't allowed to install apps: tap **Settings** and turn on **Allow from this source**, then tap back.
3. Tap **Install**. If Play Protect asks, choose **Install anyway**. The app is signed by Tableforge, just not from the Play Store.

Samsung: **Settings › Security and privacy › Install unknown apps › (your browser or My Files) › Allow**.

## 3. Join a game
1. On the host PC: **Party › Play from anywhere** (or LAN). A QR code and an invite link appear.
2. Open **Tableforge** on your phone, tap **📷 Scan the DM's QR code** and point it at the screen. Allow the camera the first time.
   - No camera? Paste the invite link (`https://…/j/CODE`) or the `tf1_…` code and tap **Connect with invite**.
   - Same Wi-Fi only: turn on **Local network** and enter `10.x.x.x:8787` plus the 6-letter code.
3. Type your name and tap **Join as guest**, or sign in. You land on your character.

## Updating
Download the newer APK and install it over the old one. Your login and last table stay. Installing works only over a Tableforge APK signed with the same key, which all official releases are.

## Verify the download (optional)
The release notes list the APK's SHA-256. On a PC: `sha256sum Tableforge-*.apk`. The signing certificate's SHA-256 is
`8C:9D:91:EC:1B:7D:87:20:71:B2:58:BA:79:24:0F:40:81:CA:D1:84:20:28:7C:EE:50:DD:D6:B9:7B:2C:04:10`.

## Troubleshooting
- **"App not installed"**: an older build signed with a different key is installed. Uninstall it first.
- **Scan button says it can't scan**: paste the link instead (older WebView).
- **Can't connect**: quick-tunnel links change every time the host restarts remote play, so ask for a fresh QR.
