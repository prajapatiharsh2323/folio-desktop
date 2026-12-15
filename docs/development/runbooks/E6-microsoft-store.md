# Microsoft Store Publishing Runbook (MSIX)

Folio Desktop packages as an **x64 MSIX** (`runFullTrust` Desktop Bridge) for Microsoft Partner Center submission.

## 1. Reserve the app in Partner Center

1. Sign in to [Microsoft Partner Center](https://partner.microsoft.com/dashboard) → **Apps and games** → **New product** → **MSIX or PWA app**.
2. Reserve your app name (for example, **Folio Reader**).
3. Open **Product management → Product identity** and copy:
   - **Package/Identity/Name** (e.g. `12345Publisher.FolioReader`)
   - **Package/Identity/Publisher** (e.g. `CN=XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX`)
   - **Package/Properties/PublisherDisplayName**

## 2. Build the Store MSIX package

From `desktop/`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-msix.ps1 `
  -IdentityName "<Package/Identity/Name>" `
  -Publisher "<Package/Identity/Publisher>" `
  -PublisherDisplayName "<PublisherDisplayName>"
```

Pass `-SkipBuild` if `src-tauri/target/release/folio-desktop.exe` is already up to date.

Output: `desktop/src-tauri/target/release/bundle/msix/Folio_<version>_x64.msix`.

> **Note on signing:** Microsoft Partner Center re-signs Store submissions with Microsoft's Store certificate, so an unsigned `.msix` with matching `IdentityName` and `Publisher` is accepted by Partner Center. To sideload locally before uploading, pass `-CertPath <path.pfx> -CertPassword <pass>` (where the certificate subject matches `-Publisher`) and install the `.cer` into `LocalMachine\TrustedPeople`.

## 3. Pre-submission verification

- Run the **Windows App Certification Kit (WACK)** against the `.msix` before uploading.
- Verify the app launches, opens `.epub` and `.pdf` files, and persists library state cleanly (Windows virtualizes `%APPDATA%\Folio` per MSIX package).

## 4. Partner Center submission declarations

- **Capabilities:** `runFullTrust` — required for local filesystem library management, ZIP backup/restore, and native file dialogs.
- **Privacy & network:** Folio makes **no network requests** and collects **no telemetry or analytics**.
- **File associations declared:** `.epub`, `.pdf`, `.html`, `.htm`, `.txt`.
