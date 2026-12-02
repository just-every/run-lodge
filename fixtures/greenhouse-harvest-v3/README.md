# Juniper Transit

Synthetic Harvest v3 responses for a fictional employer with Canadian and US operations. Every JSON file is an array with records in the documented response shape of the endpoint of the same name. Records and files use invented details and example.com addresses.

The ZIP packs the arrays and the three original byte files. The fixture exercises open, draft and closed requisitions, an inactive stage, a deleted post, a deactivated administrator, withdrawn and hired applicants, a jobless prospect, duplicate candidate IDs and duplicate email addresses, missing references, unavailable attachment bytes, an unlinked file, and interview media outside the importer’s coverage. It also includes Unicode, mixed offsets, multiline notes and sensitive feedback.

```sh
node tests/zip.mjs fixtures/greenhouse-harvest-v3 exports/juniper-transit.zip
```

- [Greenhouse Recruiting API overview](https://support.greenhouse.io/hc/en-us/articles/10568627186203-Greenhouse-API-overview)
- [Harvest v3 list endpoints and schemas](https://harvestdocs.greenhouse.io/reference/get_v3-jobs)
- [Harvest v3 attachment URLs and expiry](https://harvestdocs.greenhouse.io/reference/get_v3-attachments)
