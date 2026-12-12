## Logging off

#### Kiosko POS

- Kiosko 1.45.0 sent to QA after an end to end check on real devices
  - Built from the bump commit (f824efac), staging and production APKs in the delivery folder.
  - Checked on the S10, the A12 and the Xiaomi tablet: sold out option, forget kiosk, 0% tax, coach with section PIN, Receipt sent and a kiosk order reaching Kiosko.
  - The KDS on the tablet was registered against staging (store ALA457) and Kiosko's Test connection answered "Connected to the KDS".
  - Release notes shared with QA with every feature and fix since 1.44.

#### Salon App

- Salon App 0.8.1 sent to QA after an end to end check on real devices
  - Built from origin/main (41ec533) with push on, debug signed, staging APK in the delivery folder.
  - Checked on the A12 and the S10: hide, show and share a salon, preferences, help, language, cards, delete account with SMS code, reschedule, Updates, Book a new time and the booking bar.
  - Push for a moved appointment arrived on both devices of the same account; Developer mode opens with its password and shows the app and service versions.

#### Studio Service

- Clearer answers for the client app, deployed to staging
  - A card PayCo refuses comes back with PayCo's own reason and transaction id (cut to 200 characters), and a card never tokenized answers its own reason.
  - Every booking refusal carries its own error code instead of a generic one.
  - Deleting an account needs an SMS code the server checks.
  - Verified with new specs; Salon App 0.8.1 was tested against it on staging.
