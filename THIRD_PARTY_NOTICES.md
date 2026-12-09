# Third-party notices

OpenViet Framework's existing core and original files retain their Apache-2.0 license, unless a file states otherwise.

## OpenVietGIS public entry and identity interface

The following frontend material was copied or adapted from
[OpenVietGIS](https://github.com/nguyentrieu210/OpenVietGis/tree/51d946f33139bf3a9ef512c3bc01957c0feb75a8),
commit `51d946f33139bf3a9ef512c3bc01957c0feb75a8`:

- `packages/workbench/src/entry/LandingPage.tsx` and `landing.css`;
- `packages/workbench/src/entry/AccountForm.tsx`, `AccountVerification.tsx`,
  `RecoveryPage.tsx`, `account-dialog.css`, and `recovery.css`;
- `packages/workbench/src/entry/assets/*` (see its README for the original paths);
- `packages/workbench/src/identity/rauthy*.ts`.

The Framework preview captures in `docs/images/gis-entry/` also display these
adapted interfaces and source images.

These files retain the donor's **AGPL-3.0-or-later** license and source attribution.
The complete donor license is included in `LICENSES/AGPL-3.0-or-later.txt`.
No permission to relicense these files as Apache-2.0 is assumed.

The combined Workbench/web frontend includes Apache-2.0 and AGPL-3.0-or-later
material. Its package metadata records both licenses. Distribution or network
deployment of this combined frontend must preserve the applicable AGPL source
availability and notice obligations. This notice does not relicense independent
Framework server/core files.

Integration details and source mapping: [docs/gis-entry-migration.md](docs/gis-entry-migration.md).
