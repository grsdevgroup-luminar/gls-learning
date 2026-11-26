# Legacy certificate migration

The admin page at `/admin/certificates` adds one previous-site certificate at a time. The public `/verify` page accepts its original Unique ID. Existing imported certificates remain available when the CSV upload screen is replaced.

For a bulk migration, run the operator script against the intended database. Keep the data file outside Git. The script reads a JSON array with one object per certificate:

```json
[
  {
    "learnerName": "Example Holder",
    "standard": "ISO 39001:2012 — Road Traffic Safety Management System",
    "serial": "EXAMPLE/001",
    "uniqueId": "EXAMPLE-UNIQUE-001",
    "courseNumber": "EXAMPLE-COURSE",
    "courseStartDate": "2026-11-02",
    "courseEndDate": "2026-11-06",
    "issuedAt": "2026-11-17"
  }
]
```

Dates must use `YYYY-MM-DD`. The identifiers and names should match the certificates actually issued. The script checks date order and duplicates against both current and previous-site certificates.

From the repository root, with `DATABASE_URL` set to the intended database:

```powershell
pnpm --filter @grslearning/api legacy-certificates:import --file="C:\path\to\certificates.json"
```

This is a dry run. It prints the database host/name and the counts without writing data. Review those values. To add the records:

```powershell
pnpm --filter @grslearning/api legacy-certificates:import --file="C:\path\to\certificates.json" --apply
```

Records that already match all eight supplied fields are skipped. A matching Unique ID with different details stops the run, and the data must be reviewed. The script never deletes or updates an existing certificate. The `LegacyCertificate` migration must be deployed before running it. Do not put `DATABASE_URL` or real holder data in the repository.
