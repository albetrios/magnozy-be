# Pending and deferred — fix-lane-fourteen-edge-cases-2026-12-23-qalx

- **A DM count already frozen stays short until its next period ([D14](decisions.md)).** Only where `BILLING_PERIOD_COUNTERS_ENABLED` was on before this fix (development and local set-ups). Production's environment file is not in the repository, so its flag could not be read here; the repository's plan says it is still off.
- **The date custom property's "within last days"** compares dates with the database's date, not the organization's. Not part of bug 8; left as it is.
- **Website side**: magnozy-fe's iteration of the same name.
- **A time zone written as an offset** (`+05:30`) passes the organization's check, but Postgres reads its sign the other way round, so its "today" is wrong here and in the health numbers alike. Named zones (`Asia/Kolkata`), which the settings page offers, are right. An older problem, found by the review.
