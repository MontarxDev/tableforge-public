# Play Console data-safety answers (draft)

| Question | Answer |
|---|---|
| Does your app collect or share any of the required user data types? | **No collection by the developer.** Data goes only to a server the user chooses and controls. Check Play's current definition of "collected" before submitting. If unsure, declare it conservatively with the rows below. |
| Is all user data encrypted in transit? | **Yes** for tunnel (HTTPS) connections. LAN HTTP is opt-in ("Local network" toggle). If you declare "Yes", keep LAN HTTP off in release builds or explain it. |
| Can users request deletion? | Yes. The host owner deletes accounts and campaigns on their own computer. |
| Conservative declaration | Personal info → Name (user-chosen display name): collected, not shared, required for app functionality. Messages → Other in-app messages (chat): collected, not shared, app functionality. Audio → Voice (optional mic): collected, not shared, optional, app functionality. |
| Data shared with third parties | None |
| Camera | Used for QR scanning on the device only. Not collected. |
| Ads / analytics SDKs | None |
