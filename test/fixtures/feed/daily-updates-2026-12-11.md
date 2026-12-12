# December 11, 2026

## Kiosko POS

### fix(app): decide the phone upright lock from the screen, so split screen no longer locks a tablet

- A tablet that went through split screen stayed locked in portrait until the app was killed, because the phone lock was decided from the window size and was never undone.
- The decision now reads the physical screen (Display size, which Android reports as the full display in multi-window), and a tablet explicitly asks for every orientation, which also clears any earlier lock.
- Covered by a widget test that shrinks the window to a split-screen half and grows it back on a tablet screen, plus phone, desktop and unsized-screen cases; the old source-grep test now only checks the wiring in App.

## Salon App

### fix(appointments): finishing a payment from the appointment asks for the policy and card switches again instead of ticking them for her

- Resuming a held booking no longer marks the policy and balance consents as accepted on her behalf.
- The Payment section of the appointment now shows the same two switches as Confirm, and Finish paying stays off until she turns on the ones that apply.
- Opening the appointment from Home with the pay shortcut lands on those switches instead of paying on its own.
- New tests failed before the change and cover the resume state and the appointment widget.

## Studio Service

### feat(customer-app): deleting an account needs an SMS code the server checks

- A new POST me/delete-code sends a six digit code by SMS to the account phone through the same verification machinery as the sign-in, under its own key.
- DELETE me now needs that code in the body and only deletes when it is right and not older than 10 minutes, with distinct errors for missing, expired, wrong and too many tries.
- The code is single use, limited to 4 guesses, and both calls are throttled by phone and by IP.
- Thirteen new tests failed before the change, and the existing specs that deleted an account now send a code.

## Kiosko Fake

### feat(contract): Kiosko ready depends only on the menu, modifiers reach Orders and the kiosk reference is separate from the reader reference

- The fake Kiosko and the conformance suite now treat ready as menuLoaded only, so quotes and unpaid orders keep working with nobody signed in, matching Kiosko commit 65696612.
- CONTRACT.md documents that modifiers and memo reach the Kiosko invoice and that Orders shows the kiosk reference next to the order number, and the K1-27 example now uses 000003 as the reader referenceNumber.
- The nobody-signed-in scenario, README, panel and kiosk health reason were updated, and the suite passes except the README table test, which already failed on this machine because of CRLF checkouts.
