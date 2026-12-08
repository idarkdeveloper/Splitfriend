# Splitfriend

A small expense-splitting web app: track shared costs in groups, see who owes whom, and settle up.

## Features

- Friends and groups: split with one friend directly or with a whole group
- Expenses split equally, by exact amounts, by percentages or by shares, with categories and notes
- Per-group balances with debt simplification (fewest payments to settle everyone)
- Settle up, remind a friend, or share a group's balances through the system share sheet
- Search, spending totals by category and by person, and CSV export
- Backup and restore, undo for deletes, light and dark themes, selectable currency
- Optional account: log in to keep data online and share groups and one-to-one expenses with friends
- Works without an account too, with data saved only on the device

## Develop

```sh
npm install
npm run dev      # start the dev server
npm test         # unit tests for the splitting and balance logic
npm run build    # type-check and build to dist/
```

Money is handled as integer cents throughout (`src/lib/money.ts`), so splits always add up exactly.

## Android app

The web app is wrapped as an Android app with [Capacitor](https://capacitorjs.com) (project in `android/`).

- Every push builds an APK on GitHub Actions: open the latest **Android APK** run under the Actions tab and download the `splitfriend-apk` artifact.
- Builds are signed with a permanent key when the repository secrets `ANDROID_KEYSTORE_BASE64` (the keystore, base64-encoded, key alias `splitfriend`) and `ANDROID_KEYSTORE_PASSWORD` are set, so each new APK installs over the previous one. Without them a throwaway key is used.
- To build locally (needs JDK 21 and the Android SDK): `npm run android`, then `cd android && ./gradlew assembleDebug`. The APK lands in `android/app/build/outputs/apk/debug/`.

## Accounts and sync

Sync uses a [Supabase](https://supabase.com) project (Postgres with row level security). The project address and
publishable key are in `src/cloud.ts`; the database schema and access rules are in `supabase/schema.sql`.

- A signed-in user sees the groups they are a member of, and the people and expenses in those groups.
- Friends start as placeholders. Tapping **Invite** on a friend creates a one-time code; when the friend enters it under
  Account, the placeholder becomes their account and they see every group and one-to-one expense it is part of.
- Edits are uploaded as they happen and other people's changes are fetched every 15 seconds while the app is open.
  Edits made offline are uploaded when the connection returns. If two people edit the same expense, the last save wins.
