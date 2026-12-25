# Phooey Auth browser extensions · 0.2.2

Chrome and Firefox show codes from an unlocked Phooey Auth web tab in the same window. Sign in and manage accounts in the web app. Changes appear in the popup as soon as the selected tab has them. The popup has no password field, backup importer or independent lock timer.

## Try the extension

- **Chrome.** Extract the Chrome ZIP into its own folder. Enable Developer mode in Extensions and choose Load unpacked. Select the folder containing manifest.json.
- **Firefox 140 or newer.** Extract the unsigned Firefox ZIP. Open about:debugging, choose This Firefox, then Load Temporary Add-on and select manifest.json. This developer installation may disappear after restart.
- **Permissions.** Allow the extension to access https://auth.phooey.foo. The production packages work only with this host. The separate local preview builds use http://127.0.0.1:8794 and require the local web server. Never enter real credentials in a preview.
- **Updates.** Verify checksums.txt and replace the contents of the dedicated folder with the new ZIP. Reload the extension. The upgrade clears old session unlocks. It leaves an existing encrypted file untouched. This version never opens it. Keep your original exports if you need them for recovery.

Open Phooey Auth, unlock a profile and leave the tab open. Open the toolbar on the site where you need a code. If several vaults are unlocked, select one. Use the profile name to change tabs. The popup never merges results. If the app locks or closes, open it and unlock again. Choose Refresh to recheck the destination and request a sync. An unlocked offline web tab can supply codes while disconnected.

Select any row to copy fresh digits. On an exact approved HTTPS hostname, select **Fill** for a single code field or one group of boxes with one box per digit. The site can read those digits. Review before submitting. If the page changes or a field is ambiguous, use Copy. Clipboard contents can outlive an unlock.

**Lock web vault** locks the selected profile in the web app. Closing the popup clears the popup and leaves the existing web deadline running. Neither action prolongs a session. The browser extension keeps its theme preference. Web passwords, cookies, vault keys and setup keys stay in the app. The popup requests the selected vault’s display labels, periods, favorites, approved domains and fresh digits, and does the host comparison locally. It sends neither the destination URL nor the search query to the web app.

Both packages use activeTab, storage and scripting with access to the single Auth host. Firefox also uses clipboardWrite. Only the app tab runs the adapter in the main world. The destination uses an isolated script, pinned to the foreground document. It receives digits only on an explicit Fill action. The logo renderer embeds a fixed public Brandfetch catalog independent of account names. Missing logos fall back to initials.

## Build and verify

Use Node 24, npm, zip and Firefox. From the extracted source root, run `npm ci`, `npx playwright install chromium` and `npm run test:extensions`. Set FIREFOX_BIN if necessary. Run `npm run extensions` for the standard packages or `npm run extensions:local` for the local preview. Unpacked folders are in packages and packages/local. The standard archives are in site/public/downloads.

The browser tests intercept the app origin in disposable profiles and exercise the actual adapter and TOTP generator with fictional accounts. Chromium invokes the installed toolbar. Firefox uses a temporary test driver and permission for three intercepted destinations. The full repository also runs a paired test with a local Worker and Apple simulator. Do not run these tests in your own browser profile.
