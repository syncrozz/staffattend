# Microsoft 365 Authentication Setup (Microsoft Entra ID + Firebase Authentication)

This document records the external Microsoft Entra ID and Firebase Console configuration required to activate **Microsoft 365 (`microsoft.com`)** sign-in in STAFFATTEND (`syncrozzstaffattend`).

> **Security rule:** Never commit Application (client) IDs, Directory (tenant) IDs, or client secrets to frontend source code, `.env.example`, or public configuration files. Client secrets must remain strictly inside Firebase Authentication Console.

## 1. Register STAFFATTEND in Microsoft Entra ID

1. Sign in to the [Microsoft Entra admin center](https://entra.microsoft.com/) using an authorized organizational account.
2. Navigate to **Identity → Applications → App registrations → New registration**.
3. Enter application name: `STAFFATTEND` (or institutional equivalent).

## 2. Determine MARA Organizational Tenant Configuration

- Choose the account type matching MARA's Entra ID policy:
  - **Single tenant** (*Accounts in this organizational directory only — MARA only*): Recommended if only MARA organizational accounts (`@mara.gov.my` / MARA Entra tenant) should authenticate.
  - **Multitenant** (*Accounts in any organizational directory*): Only if multiple separate Entra ID organizations must sign in.
- Record the **Directory (tenant) ID** if required by your Firebase Authentication Microsoft provider configuration.

## 3. Configure Supported Account Types & Redirect URI

1. Under **Redirect URI**, select **Web** and enter the exact Firebase Authentication OAuth handler URI shown in Firebase Console for `syncrozzstaffattend`:
   ```
   https://syncrozzstaffattend.firebaseapp.com/__/auth/handler
   ```
   *(Verify the exact URI in Firebase Console → Authentication → Sign-in method → Microsoft.)*
2. Save the registration.

## 4. Obtain Application (Client) ID

1. On the App registration **Overview** page, copy the **Application (client) ID**.

## 5. Create Client Secret

1. Navigate to **Certificates & secrets → Client secrets → New client secret**.
2. Add a description (e.g. `Firebase Auth STAFFATTEND`) and select an expiry policy compliant with MARA IT governance.
3. Copy the **Value** immediately (it will be masked after leaving the page). Never commit this secret to GitHub or `.env.example`.

## 6. Configure API Permissions / Token Claims

Ensure standard OpenID Connect permissions (`openid`, `profile`, `email`, `User.Read`) are granted so Microsoft returns a verified organizational email claim to Firebase Authentication.

## 7. Enable Microsoft Provider in Firebase Authentication

1. Open [Firebase Console](https://console.firebase.google.com/) for project `syncrozzstaffattend`.
2. Navigate to **Authentication → Sign-in method → Add new provider → Microsoft**.
3. Enable **Microsoft**.
4. Enter:
   - **Application ID** (from Microsoft Entra ID)
   - **Application secret** (from Microsoft Entra ID)
   - If using single-tenant MARA Entra ID, specify the MARA **Tenant ID** in Firebase's optional Microsoft tenant configuration (if supported/required by your tenant policy).
5. Confirm **Authorized domains** includes all deployment domains (including `localhost` for local testing and your production/preview domains).
6. Keep **Google** enabled as the secondary provider so existing users and Platform Owners retain uninterrupted access.
7. Keep Firebase Authentication's **"One account per email address"** setting enabled unless explicitly audited otherwise, so conflicting credentials trigger the safe manual account-linking flow (`linkWithPopup`) rather than silent auto-merging.

## 8. Activation Notice

Until Steps 1–7 are completed in Microsoft Entra ID and Firebase Console, clicking **Log Masuk dengan Microsoft** in STAFFATTEND will safely report that the Microsoft provider is not yet enabled (`auth/operation-not-allowed`), while Google sign-in continues operating normally.
