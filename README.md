# Splitfriend

A small expense-splitting web app: track shared costs in groups, see who owes whom, and settle up.

## Features

- Friends and groups: split with one friend directly or with a whole group
- Expenses split equally, by exact amounts, by percentages or by shares, with categories and notes
- Per-group balances with debt simplification (fewest payments to settle everyone)
- Settle up, remind a friend, or share a group's balances through the system share sheet
- Search, spending totals by category and by person, and CSV export
- Backup and restore, undo for deletes, light and dark themes, selectable currency
- Data is saved on the device (localStorage); there is no account or server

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

- Every push builds a debug APK on GitHub Actions: open the latest **Android APK** run under the Actions tab and download the `splitfriend-debug-apk` artifact.
- To build locally (needs JDK 21 and the Android SDK): `npm run android`, then `cd android && ./gradlew assembleDebug`. The APK lands in `android/app/build/outputs/apk/debug/`.
